# =============================================================================
# Edge / access layer - selected by var.exposure and var.allow_external_users
#
#  PUBLIC   : Users -> CloudFront (TLS 1.2+, Shield Standard DDoS, geo/edge
#             caching) -> [secret origin header] -> WAF -> ALB (only accepts
#             CloudFront's managed prefix list).
#  INTRANET : Employees -> VPN / Direct Connect / Transit Gateway -> internal ALB.
#  INTRANET + external users : partners/remote staff -> AWS Verified Access
#             (zero trust: IdP identity + policy evaluated on EVERY request,
#             no network-level VPN access) -> internal ALB.
# =============================================================================
locals {
  verified_access = var.exposure == "intranet" && var.allow_external_users
}

# ------------------------------------------------------------- PUBLIC mode
resource "aws_cloudfront_distribution" "main" {
  count           = var.exposure == "public" ? 1 : 0
  enabled         = true
  is_ipv6_enabled = true
  aliases         = [var.domain_name]
  price_class     = "PriceClass_100"
  http_version    = "http2and3"
  comment         = "${local.name} edge"

  origin {
    origin_id   = "alb"
    domain_name = aws_lb.main.dns_name
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
    custom_header {
      name  = "X-Origin-Verify" # WAF on the ALB blocks requests without it
      value = random_password.origin_verify.result
    }
  }

  # SPA static assets: cached at the edge.
  ordered_cache_behavior {
    path_pattern               = "/assets/*"
    target_origin_id           = "alb"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized
    response_headers_policy_id = "67f7725c-6f97-4210-82d7-5512b31e9d03" # Managed-SecurityHeadersPolicy
  }

  # Everything else (HTML + API): never cached, all headers/cookies forwarded.
  default_cache_behavior {
    target_origin_id         = "alb"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" # Managed-CachingDisabled
    origin_request_policy_id = "216adef6-5c7f-47e4-b989-5492eafa07d3" # Managed-AllViewer
  }

  restrictions {
    geo_restriction {
      restriction_type = "none" # set "whitelist" + locations = ["CA"] to serve Canada only
    }
  }

  viewer_certificate {
    acm_certificate_arn      = var.cloudfront_certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  logging_config {
    bucket          = aws_s3_bucket.alb_logs.bucket_domain_name
    prefix          = "cloudfront/"
    include_cookies = false
  }
}

# ---------------------------------------- INTRANET + external users (ZTNA)
resource "aws_security_group" "verified_access" {
  count       = local.verified_access ? 1 : 0
  name_prefix = "${local.name}-ava-"
  vpc_id      = module.vpc.vpc_id
  description = "AWS Verified Access endpoint ENIs"
  egress {
    description     = "To internal ALB"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }
}

resource "aws_verifiedaccess_trust_provider" "idp" {
  count                    = local.verified_access ? 1 : 0
  policy_reference_name    = "idp"
  trust_provider_type      = "user"
  user_trust_provider_type = "oidc"
  oidc_options {
    issuer                 = var.oidc_issuer
    authorization_endpoint = "${var.oidc_issuer}/authorize"
    token_endpoint         = "${var.oidc_issuer}/token"
    user_info_endpoint     = "${var.oidc_issuer}/userinfo"
    client_id              = var.oidc_client_id
    client_secret          = var.oidc_client_secret
    scope                  = "openid email groups"
  }
}

resource "aws_verifiedaccess_instance" "main" {
  count       = local.verified_access ? 1 : 0
  description = "${local.name} zero-trust access"
}

resource "aws_verifiedaccess_instance_trust_provider_attachment" "main" {
  count                            = local.verified_access ? 1 : 0
  verifiedaccess_instance_id       = aws_verifiedaccess_instance.main[0].id
  verifiedaccess_trust_provider_id = aws_verifiedaccess_trust_provider.idp[0].id
}

resource "aws_verifiedaccess_group" "main" {
  count                      = local.verified_access ? 1 : 0
  verifiedaccess_instance_id = aws_verifiedaccess_instance.main[0].id
  # Cedar policy: only members of the IdP group may reach the app.
  policy_document = <<-EOT
    permit(principal, action, resource)
    when { context.idp.groups.contains("caretrading-external-users") };
  EOT
  depends_on = [aws_verifiedaccess_instance_trust_provider_attachment.main]
}

resource "aws_verifiedaccess_endpoint" "app" {
  count                    = local.verified_access ? 1 : 0
  verified_access_group_id = aws_verifiedaccess_group.main[0].id
  endpoint_type            = "load-balancer"
  attachment_type          = "vpc"
  application_domain       = var.domain_name
  domain_certificate_arn   = var.acm_certificate_arn
  endpoint_domain_prefix   = "caretrading"
  security_group_ids       = [aws_security_group.verified_access[0].id]
  load_balancer_options {
    load_balancer_arn = aws_lb.main.arn
    port              = 443
    protocol          = "https"
    subnet_ids        = module.vpc.private_subnets
  }
}
