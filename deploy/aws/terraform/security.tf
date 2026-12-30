# =============================================================================
# Security controls: KMS, security groups (least privilege chain), WAF,
# GuardDuty, Security Hub.
# =============================================================================
data "aws_caller_identity" "current" {}

# ---- Customer-managed KMS key (encryption at rest for logs, DBs, secrets, ECR)
resource "aws_kms_key" "main" {
  description             = "${local.name} data encryption key"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AccountAdmin"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        Sid       = "CloudWatchLogs"
        Effect    = "Allow"
        Principal = { Service = "logs.${var.region}.amazonaws.com" }
        Action    = ["kms:Encrypt*", "kms:Decrypt*", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"]
        Resource  = "*"
      }
    ]
  })
}

resource "aws_kms_alias" "main" {
  name          = "alias/${local.name}"
  target_key_id = aws_kms_key.main.key_id
}

# ---- Security groups: each tier accepts traffic ONLY from the tier in front of it.
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

resource "aws_security_group" "alb" {
  name_prefix = "${local.name}-alb-"
  vpc_id      = module.vpc.vpc_id
  description = "ALB: HTTPS from CloudFront (public) or corporate CIDRs (intranet)"
  lifecycle { create_before_destroy = true }
}

resource "aws_vpc_security_group_ingress_rule" "alb_cloudfront" {
  count             = var.exposure == "public" ? 1 : 0
  security_group_id = aws_security_group.alb.id
  description       = "HTTPS from CloudFront edge only (no direct internet access to ALB)"
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "alb_intranet" {
  for_each          = var.exposure == "intranet" ? toset(var.intranet_cidrs) : toset([])
  security_group_id = aws_security_group.alb.id
  description       = "HTTPS from corporate network"
  cidr_ipv4         = each.value
  from_port         = 443
  to_port           = 443
  ip_protocol       = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "alb_verified_access" {
  count                        = local.verified_access ? 1 : 0
  security_group_id            = aws_security_group.alb.id
  description                  = "HTTPS from AWS Verified Access endpoint"
  referenced_security_group_id = aws_security_group.verified_access[0].id
  from_port                    = 443
  to_port                      = 443
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_egress_rule" "alb_to_web" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.web.id
  from_port                    = 8080
  to_port                      = 8080
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "web" {
  name_prefix = "${local.name}-web-"
  vpc_id      = module.vpc.vpc_id
  description = "Web tier (nginx): from ALB only"
}

resource "aws_vpc_security_group_ingress_rule" "web_from_alb" {
  security_group_id            = aws_security_group.web.id
  referenced_security_group_id = aws_security_group.alb.id
  from_port                    = 8080
  to_port                      = 8080
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "gateway" {
  name_prefix = "${local.name}-gw-"
  vpc_id      = module.vpc.vpc_id
  description = "API gateway: from web tier only"
}

resource "aws_vpc_security_group_ingress_rule" "gateway_from_web" {
  security_group_id            = aws_security_group.gateway.id
  referenced_security_group_id = aws_security_group.web.id
  from_port                    = 8080
  to_port                      = 8080
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "services" {
  name_prefix = "${local.name}-svc-"
  vpc_id      = module.vpc.vpc_id
  description = "Microservices: from gateway and each other only"
}

resource "aws_vpc_security_group_ingress_rule" "services_from_gateway" {
  security_group_id            = aws_security_group.services.id
  referenced_security_group_id = aws_security_group.gateway.id
  from_port                    = 4001
  to_port                      = 4003
  ip_protocol                  = "tcp"
}

resource "aws_vpc_security_group_ingress_rule" "services_from_services" {
  security_group_id            = aws_security_group.services.id
  referenced_security_group_id = aws_security_group.services.id
  from_port                    = 4001
  to_port                      = 4003
  ip_protocol                  = "tcp"
}

# Egress for app tiers: HTTPS (VPC endpoints) + inter-tier ports inside the VPC only.
resource "aws_vpc_security_group_egress_rule" "app_egress" {
  for_each          = { web = aws_security_group.web.id, gw = aws_security_group.gateway.id, svc = aws_security_group.services.id }
  security_group_id = each.value
  description       = "Traffic stays inside the VPC (AWS APIs via VPC endpoints)"
  cidr_ipv4         = var.vpc_cidr
  ip_protocol       = "-1"
}

# SSO: HTTPS egress (via NAT) to the identity provider, for auth-service only.
resource "aws_security_group" "auth_idp" {
  count       = var.app_sso_issuer == "" ? 0 : 1
  name_prefix = "${local.name}-idp-"
  vpc_id      = module.vpc.vpc_id
  description = "auth-service: outbound HTTPS to the OIDC provider"
}

resource "aws_vpc_security_group_egress_rule" "auth_idp_https" {
  count             = var.app_sso_issuer == "" ? 0 : 1
  security_group_id = aws_security_group.auth_idp[0].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_security_group" "postgres" {
  name_prefix = "${local.name}-pg-"
  vpc_id      = module.vpc.vpc_id
  description = "RDS PostgreSQL: from microservices only"
}

resource "aws_vpc_security_group_ingress_rule" "pg_from_services" {
  security_group_id            = aws_security_group.postgres.id
  referenced_security_group_id = aws_security_group.services.id
  from_port                    = 5432
  to_port                      = 5432
  ip_protocol                  = "tcp"
}

resource "aws_security_group" "docdb" {
  name_prefix = "${local.name}-docdb-"
  vpc_id      = module.vpc.vpc_id
  description = "DocumentDB (MongoDB API): from microservices only"
}

resource "aws_vpc_security_group_ingress_rule" "docdb_from_services" {
  security_group_id            = aws_security_group.docdb.id
  referenced_security_group_id = aws_security_group.services.id
  from_port                    = 27017
  to_port                      = 27017
  ip_protocol                  = "tcp"
}

# ---- AWS WAF (regional, on the ALB) ---------------------------------------
# Managed rule groups + rate limits + Bot Control + Account Takeover Prevention:
# the main shield against automated / AI-driven attack tooling.
resource "aws_wafv2_web_acl" "main" {
  name  = local.name
  scope = "REGIONAL"

  default_action {
    allow {}
  }

  # Only CloudFront may reach the ALB in public mode (shared secret header).
  dynamic "rule" {
    for_each = var.exposure == "public" ? [1] : []
    content {
      name     = "require-cloudfront-origin-header"
      priority = 0
      action {
        block {}
      }
      statement {
        not_statement {
          statement {
            byte_match_statement {
              search_string         = random_password.origin_verify.result
              positional_constraint = "EXACTLY"
              field_to_match {
                single_header { name = "x-origin-verify" }
              }
              text_transformation {
                priority = 0
                type     = "NONE"
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "origin-verify"
        sampled_requests_enabled   = true
      }
    }
  }

  rule {
    name     = "ip-reputation"
    priority = 1
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesAmazonIpReputationList"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "ip-reputation"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "anonymous-ip"
    priority = 2
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesAnonymousIpList"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "anonymous-ip"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "common"
    priority = 3
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesCommonRuleSet"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "common"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "known-bad-inputs"
    priority = 4
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesKnownBadInputsRuleSet"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "known-bad-inputs"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "sqli"
    priority = 5
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesSQLiRuleSet"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "sqli"
      sampled_requests_enabled   = true
    }
  }

  # Bot Control (targeted): detects sophisticated / AI-driven bots via browser
  # fingerprinting and behavioural analysis, challenges them silently.
  rule {
    name     = "bot-control"
    priority = 6
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesBotControlRuleSet"
        managed_rule_group_configs {
          aws_managed_rules_bot_control_rule_set {
            inspection_level        = "TARGETED"
            enable_machine_learning = true
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "bot-control"
      sampled_requests_enabled   = true
    }
  }

  # Account Takeover Prevention: stolen-credential checks + login anomaly detection.
  rule {
    name     = "account-takeover-prevention"
    priority = 7
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesATPRuleSet"
        managed_rule_group_configs {
          aws_managed_rules_atp_rule_set {
            login_path = "/api/auth/login"
            request_inspection {
              payload_type = "JSON"
              username_field { identifier = "/username" }
              password_field { identifier = "/password" }
            }
            response_inspection {
              status_code {
                success_codes = [200]
                failure_codes = [401]
              }
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "atp"
      sampled_requests_enabled   = true
    }
  }

  # Cluster-wide rate limits (the in-app limits are per instance).
  rule {
    name     = "rate-limit-auth"
    priority = 8
    action {
      block {}
    }
    statement {
      rate_based_statement {
        limit                 = 100
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
        scope_down_statement {
          byte_match_statement {
            search_string         = "/api/auth/"
            positional_constraint = "STARTS_WITH"
            field_to_match {
              uri_path {}
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "rate-limit-auth"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "rate-limit-global"
    priority = 9
    action {
      block {}
    }
    statement {
      rate_based_statement {
        limit                 = 2000
        evaluation_window_sec = 300
        aggregate_key_type    = "IP"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "rate-limit-global"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = local.name
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl_association" "alb" {
  resource_arn = aws_lb.main.arn
  web_acl_arn  = aws_wafv2_web_acl.main.arn
}

resource "aws_cloudwatch_log_group" "waf" {
  name              = "aws-waf-logs-${local.name}" # prefix required by WAF
  retention_in_days = 365
  kms_key_id        = aws_kms_key.main.arn
}

resource "aws_wafv2_web_acl_logging_configuration" "main" {
  resource_arn            = aws_wafv2_web_acl.main.arn
  log_destination_configs = [aws_cloudwatch_log_group.waf.arn]
  redacted_fields {
    single_header { name = "authorization" }
  }
  redacted_fields {
    single_header { name = "cookie" }
  }
}

# Shared secret CloudFront adds to origin requests (blocks direct-to-ALB bypass).
resource "random_password" "origin_verify" {
  length  = 48
  special = false
}

# ---- Threat detection & posture management --------------------------------
resource "aws_guardduty_detector" "main" {
  enable                       = true
  finding_publishing_frequency = "FIFTEEN_MINUTES"
}

resource "aws_guardduty_detector_feature" "runtime" {
  detector_id = aws_guardduty_detector.main.id
  name        = "RUNTIME_MONITORING"
  status      = "ENABLED"
  additional_configuration {
    name   = "ECS_FARGATE_AGENT_MANAGEMENT"
    status = "ENABLED"
  }
}

resource "aws_guardduty_detector_feature" "rds" {
  detector_id = aws_guardduty_detector.main.id
  name        = "RDS_LOGIN_EVENTS"
  status      = "ENABLED"
}

resource "aws_securityhub_account" "main" {}

resource "aws_securityhub_standards_subscription" "fsbp" {
  depends_on    = [aws_securityhub_account.main]
  standards_arn = "arn:aws:securityhub:${var.region}::standards/aws-foundational-security-best-practices/v/1.0.0"
}
