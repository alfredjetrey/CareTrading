# =============================================================================
# Compute: ECR + ECS Fargate + Cloud Map + Application Load Balancer
#
#   ALB (HTTPS, TLS 1.3) -> web (nginx SPA + /api proxy) -> api-gateway
#                        -> auth | trading | audit services -> RDS / DocumentDB
#
# Every task: private subnet, no public IP, read-only root filesystem,
# non-root user, secrets injected from Secrets Manager at start-up.
# =============================================================================

locals {
  internal_domain = "caretrading.internal"
  rds_ca          = "/certs/rds-global-bundle.pem" # baked into the service image
  app_secret      = aws_secretsmanager_secret.app.arn
  pg_master       = aws_db_instance.postgres.master_user_secret[0].secret_arn
  docdb_master    = aws_docdb_cluster.main.master_user_secret[0].secret_arn
  mongo_url       = "mongodb://${aws_docdb_cluster.main.endpoint}:27017/caretrading?tls=true&tlsCAFile=${local.rds_ca}&replicaSet=rs0&readPreference=secondaryPreferred&retryWrites=false&authSource=caretrading"

  common_env = {
    NODE_ENV           = "production"
    LOG_LEVEL          = "info"
    TRUST_PROXY_HOPS   = "2"
    AUTH_JWKS_URL      = "http://auth.${local.internal_domain}:4001/.well-known/jwks.json"
    AUDIT_SERVICE_URL  = "http://audit.${local.internal_domain}:4003"
    PGHOST             = aws_db_instance.postgres.address
    PGPORT             = "5432"
    PGDATABASE         = "caretrading"
    DB_SSL             = "true"
    DB_SSL_CA_PATH     = local.rds_ca
  }

  # name => container settings. "secrets" maps ENV_NAME => "<secret arn>:<json key>::"
  services = {
    web = {
      image   = "web", port = 8080, cpu = 256, memory = 512, sg = aws_security_group.web.id, min = 2, max = 6
      env     = tomap({ API_UPSTREAM = "gateway.${local.internal_domain}:8080", TRUSTED_PROXY_CIDR = var.vpc_cidr })
      secrets = tomap({})
    }
    gateway = {
      image = "api-gateway", port = 8080, cpu = 512, memory = 1024, sg = aws_security_group.gateway.id, min = 2, max = 10
      env = tomap({
        TRUST_PROXY_HOPS    = "1"
        AUTH_SERVICE_URL    = "http://auth.${local.internal_domain}:4001"
        TRADING_SERVICE_URL = "http://trading.${local.internal_domain}:4002"
        CORS_ORIGINS        = "https://${var.domain_name}"
      })
      secrets = tomap({ INTERNAL_SERVICE_TOKEN = "${local.app_secret}:INTERNAL_SERVICE_TOKEN::" })
    }
    auth = {
      image = "auth-service", port = 4001, cpu = 512, memory = 1024, sg = aws_security_group.services.id, min = 2, max = 6
      env = tomap(merge({ PORT = "4001", PGUSER = "ct_auth_app", COOKIE_SECURE = "true" }, var.app_sso_issuer == "" ? {} : {
        SSO_ENABLED       = "true"
        OIDC_ISSUER       = var.app_sso_issuer
        OIDC_CLIENT_ID    = var.app_sso_client_id
        OIDC_REDIRECT_URI = "https://${var.domain_name}/api/auth/sso/callback"
      }))
      secrets = tomap(merge({
        PGPASSWORD             = "${local.app_secret}:AUTH_DB_PASSWORD::"
        JWT_PRIVATE_KEY        = "${local.app_secret}:JWT_PRIVATE_KEY::"
        INTERNAL_SERVICE_TOKEN = "${local.app_secret}:INTERNAL_SERVICE_TOKEN::"
      }, var.app_sso_client_secret_arn == "" ? {} : { OIDC_CLIENT_SECRET = var.app_sso_client_secret_arn }))
    }
    trading = {
      image = "trading-service", port = 4002, cpu = 512, memory = 1024, sg = aws_security_group.services.id, min = 2, max = 10
      env   = tomap({ PORT = "4002", PGUSER = "ct_trading_app", MONGO_URL = local.mongo_url, MONGO_USERNAME = "ct_trading_svc", MONGO_DB = "caretrading", STARTING_CASH = "100000.00" })
      secrets = tomap({
        PGPASSWORD             = "${local.app_secret}:TRADING_DB_PASSWORD::"
        MONGO_PASSWORD         = "${local.app_secret}:MONGO_TRADING_PASSWORD::"
        INTERNAL_SERVICE_TOKEN = "${local.app_secret}:INTERNAL_SERVICE_TOKEN::"
      })
    }
    audit = {
      image = "audit-service", port = 4003, cpu = 256, memory = 512, sg = aws_security_group.services.id, min = 2, max = 4
      env   = tomap({ PORT = "4003", MONGO_URL = local.mongo_url, MONGO_USERNAME = "ct_audit_svc", MONGO_DB = "caretrading" })
      secrets = tomap({
        MONGO_PASSWORD         = "${local.app_secret}:MONGO_AUDIT_PASSWORD::"
        AUDIT_HMAC_KEY         = "${local.app_secret}:AUDIT_HMAC_KEY::"
        INTERNAL_SERVICE_TOKEN = "${local.app_secret}:INTERNAL_SERVICE_TOKEN::"
      })
    }
  }
}

# ---------------------------------------------------------------------- ECR
resource "aws_ecr_repository" "repo" {
  for_each             = toset(["web", "api-gateway", "auth-service", "trading-service", "audit-service", "db-init"])
  name                 = "caretrading/${each.key}"
  image_tag_mutability = "IMMUTABLE" # a deployed tag can never be silently replaced
  force_delete         = var.environment != "prod"
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = aws_kms_key.main.arn
  }
}

resource "aws_ecr_lifecycle_policy" "repo" {
  for_each   = aws_ecr_repository.repo
  repository = each.value.name
  policy = jsonencode({
    rules = [{ rulePriority = 1, description = "Keep last 30 images", selection = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }, action = { type = "expire" } }]
  })
}

# ------------------------------------------------------------------- ECS
resource "aws_ecs_cluster" "main" {
  name = local.name
  setting {
    name  = "containerInsights"
    value = "enhanced"
  }
}

resource "aws_service_discovery_private_dns_namespace" "internal" {
  name = local.internal_domain
  vpc  = module.vpc.vpc_id
}

resource "aws_service_discovery_service" "svc" {
  for_each = local.services
  name     = each.key
  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.internal.id
    dns_records {
      ttl  = 10
      type = "A"
    }
    routing_policy = "MULTIVALUE"
  }
}

resource "aws_cloudwatch_log_group" "svc" {
  for_each          = merge(local.services, { db-init = {} })
  name              = "/ecs/${local.name}/${each.key}"
  retention_in_days = 365
  kms_key_id        = aws_kms_key.main.arn
}

# ---- IAM: execution role (pull image, read ONLY our secrets) and a task role
#      with no permissions at all (the app itself never calls AWS APIs).
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "execution" {
  name_prefix        = "${local.name}-exec-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "execution_secrets" {
  role = aws_iam_role.execution.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = concat([local.app_secret, local.pg_master, local.docdb_master], compact([var.app_sso_client_secret_arn])) },
      { Effect = "Allow", Action = ["kms:Decrypt"], Resource = [aws_kms_key.main.arn] }
    ]
  })
}

resource "aws_iam_role" "task" {
  name_prefix        = "${local.name}-task-"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
}

resource "aws_ecs_task_definition" "svc" {
  for_each                 = local.services
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64" # Graviton: better price/performance
  }

  container_definitions = jsonencode([{
    name                   = each.key
    image                  = "${aws_ecr_repository.repo[each.value.image].repository_url}:${var.image_tag}"
    essential              = true
    readonlyRootFilesystem = true
    user                   = each.key == "web" ? "101" : "1000"
    portMappings           = [{ containerPort = each.value.port, protocol = "tcp" }]
    environment = [for k, v in merge(each.key == "web" ? {} : local.common_env, each.value.env) : { name = k, value = v }]
    secrets     = [for k, v in each.value.secrets : { name = k, valueFrom = v }]
    linuxParameters = {
      initProcessEnabled = true
      capabilities       = { drop = ["ALL"] }
    }
    mountPoints = [{ sourceVolume = "tmp", containerPath = "/tmp" }]
    healthCheck = {
      command  = ["CMD-SHELL", "wget -qO- http://127.0.0.1:${each.value.port}/healthz || exit 1"]
      interval = 15
      timeout  = 5
      retries  = 3
    }
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.svc[each.key].name
        awslogs-region        = var.region
        awslogs-stream-prefix = each.key
      }
    }
  }])

  volume { name = "tmp" }
}

resource "aws_ecs_service" "svc" {
  for_each                           = local.services
  name                               = each.key
  cluster                            = aws_ecs_cluster.main.id
  task_definition                    = aws_ecs_task_definition.svc[each.key].arn
  desired_count                      = each.value.min
  launch_type                        = "FARGATE"
  platform_version                   = "LATEST"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  enable_execute_command             = false # no shell access into production containers
  propagate_tags                     = "SERVICE"

  deployment_circuit_breaker {
    enable   = true
    rollback = true # failed deploys roll back automatically
  }

  network_configuration {
    subnets          = module.vpc.private_subnets
    # auth-service alone may reach the identity provider when SSO is on.
    security_groups  = concat([each.value.sg], each.key == "auth" ? aws_security_group.auth_idp[*].id : [])
    assign_public_ip = false
  }

  service_registries {
    registry_arn = aws_service_discovery_service.svc[each.key].arn
  }

  dynamic "load_balancer" {
    for_each = each.key == "web" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.web.arn
      container_name   = "web"
      container_port   = 8080
    }
  }

  lifecycle { ignore_changes = [desired_count] } # owned by auto scaling
}

resource "aws_appautoscaling_target" "svc" {
  for_each           = local.services
  service_namespace  = "ecs"
  resource_id        = "service/${aws_ecs_cluster.main.name}/${aws_ecs_service.svc[each.key].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  min_capacity       = each.value.min
  max_capacity       = each.value.max
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each           = local.services
  name               = "${each.key}-cpu"
  policy_type        = "TargetTrackingScaling"
  service_namespace  = "ecs"
  resource_id        = aws_appautoscaling_target.svc[each.key].resource_id
  scalable_dimension = aws_appautoscaling_target.svc[each.key].scalable_dimension
  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 120
    scale_out_cooldown = 30
    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}

# ---- One-shot database initialisation task (run by CI before each deploy).
resource "aws_ecs_task_definition" "db_init" {
  family                   = "${local.name}-db-init"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }
  container_definitions = jsonencode([{
    name                   = "db-init"
    image                  = "${aws_ecr_repository.repo["db-init"].repository_url}:${var.image_tag}"
    essential              = true
    readonlyRootFilesystem = true
    user                   = "1000"
    environment = [for k, v in merge(local.common_env, {
      MONGO_ADMIN_URL = "mongodb://${aws_docdb_cluster.main.endpoint}:27017/?tls=true&tlsCAFile=${local.rds_ca}&replicaSet=rs0&retryWrites=false"
    }) : { name = k, value = v }]
    secrets = [
      { name = "PGUSER", valueFrom = "${local.pg_master}:username::" },
      { name = "PGPASSWORD", valueFrom = "${local.pg_master}:password::" },
      { name = "MONGO_ADMIN_USERNAME", valueFrom = "${local.docdb_master}:username::" },
      { name = "MONGO_ADMIN_PASSWORD", valueFrom = "${local.docdb_master}:password::" },
      { name = "AUTH_DB_PASSWORD", valueFrom = "${local.app_secret}:AUTH_DB_PASSWORD::" },
      { name = "TRADING_DB_PASSWORD", valueFrom = "${local.app_secret}:TRADING_DB_PASSWORD::" },
      { name = "MONGO_AUDIT_PASSWORD", valueFrom = "${local.app_secret}:MONGO_AUDIT_PASSWORD::" },
      { name = "MONGO_TRADING_PASSWORD", valueFrom = "${local.app_secret}:MONGO_TRADING_PASSWORD::" },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.svc["db-init"].name
        awslogs-region        = var.region
        awslogs-stream-prefix = "db-init"
      }
    }
  }])
}

# ------------------------------------------------------------------- ALB
resource "aws_s3_bucket" "alb_logs" {
  bucket_prefix = "${local.name}-alb-logs-"
  force_destroy = var.environment != "prod"
}

resource "aws_s3_bucket_public_access_block" "alb_logs" {
  bucket                  = aws_s3_bucket.alb_logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" } # ALB log delivery requires SSE-S3
  }
}

resource "aws_s3_bucket_policy" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Principal = { Service = "logdelivery.elasticloadbalancing.amazonaws.com" }, Action = "s3:PutObject", Resource = "${aws_s3_bucket.alb_logs.arn}/*" },
      { Effect = "Deny", Principal = "*", Action = "s3:*", Resource = [aws_s3_bucket.alb_logs.arn, "${aws_s3_bucket.alb_logs.arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } }
    ]
  })
}

resource "aws_lb" "main" {
  name                       = local.name
  load_balancer_type         = "application"
  internal                   = var.exposure == "intranet" # intranet => no public IPs at all
  subnets                    = var.exposure == "intranet" ? module.vpc.private_subnets : module.vpc.public_subnets
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true # mitigates HTTP request smuggling / header injection
  desync_mitigation_mode     = "strictest"
  enable_deletion_protection = var.environment == "prod"
  idle_timeout               = 60
  access_logs {
    bucket  = aws_s3_bucket.alb_logs.id
    enabled = true
  }
  depends_on = [aws_s3_bucket_policy.alb_logs]
}

resource "aws_lb_target_group" "web" {
  name_prefix = "ctweb-"
  port        = 8080
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = module.vpc.vpc_id
  health_check {
    path                = "/healthz"
    matcher             = "200"
    interval            = 15
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
  deregistration_delay = 30
  lifecycle { create_before_destroy = true }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-Res-2021-06" # TLS 1.3 + strong TLS 1.2 ciphers only
  certificate_arn   = var.acm_certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
}
