# =============================================================================
# Data tier: RDS PostgreSQL + Amazon DocumentDB (MongoDB-compatible API)
# - Isolated subnets (no internet route), SG-restricted to microservices.
# - Encryption at rest (KMS) and in transit (TLS enforced by parameter groups).
# - Master credentials managed + rotated by AWS (never in Terraform state).
# - Application secrets generated with EPHEMERAL resources and stored through
#   write-only attributes: they never appear in plan output or state.
# =============================================================================

# ---------------------------------------------------------------- PostgreSQL
resource "aws_db_parameter_group" "postgres" {
  name_prefix = "${local.name}-pg17-"
  family      = "postgres17"

  parameter {
    name  = "rds.force_ssl" # reject any non-TLS connection
    value = "1"
  }
  parameter {
    name  = "password_encryption"
    value = "scram-sha-256"
  }
  parameter {
    name  = "log_connections"
    value = "1"
  }
  parameter {
    name  = "log_disconnections"
    value = "1"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "500" # slow-query log for optimisation
  }
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements,pgaudit"
    apply_method = "pending-reboot"
  }
  parameter {
    name  = "pgaudit.log"
    value = "ddl,role"
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_db_instance" "postgres" {
  identifier                          = "${local.name}-pg"
  engine                              = "postgres"
  engine_version                      = "17"
  instance_class                      = var.environment == "prod" ? "db.r7g.large" : "db.t4g.medium"
  allocated_storage                   = 50
  max_allocated_storage               = 500
  storage_type                        = "gp3"
  storage_encrypted                   = true
  kms_key_id                          = aws_kms_key.main.arn
  db_name                             = "caretrading"
  username                            = "ct_owner"
  manage_master_user_password         = true # AWS-managed secret with rotation
  master_user_secret_kms_key_id       = aws_kms_key.main.arn
  iam_database_authentication_enabled = true

  db_subnet_group_name   = module.vpc.database_subnet_group_name
  vpc_security_group_ids = [aws_security_group.postgres.id]
  publicly_accessible    = false
  multi_az               = var.environment == "prod"
  parameter_group_name   = aws_db_parameter_group.postgres.name

  backup_retention_period         = var.environment == "prod" ? 35 : 7
  backup_window                   = "03:00-04:00"
  maintenance_window              = "sun:04:30-sun:05:30"
  copy_tags_to_snapshot           = true
  deletion_protection             = var.environment == "prod"
  skip_final_snapshot             = var.environment != "prod"
  final_snapshot_identifier       = "${local.name}-pg-final"
  auto_minor_version_upgrade      = true
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]

  performance_insights_enabled          = true
  performance_insights_kms_key_id       = aws_kms_key.main.arn
  performance_insights_retention_period = 7
  monitoring_interval                   = 60
  monitoring_role_arn                   = aws_iam_role.rds_monitoring.arn
}

resource "aws_iam_role" "rds_monitoring" {
  name_prefix = "${local.name}-rds-mon-"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "monitoring.rds.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}

resource "aws_iam_role_policy_attachment" "rds_monitoring" {
  role       = aws_iam_role.rds_monitoring.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonRDSEnhancedMonitoringRole"
}

# ---------------------------------------------------------------- DocumentDB
resource "aws_docdb_cluster_parameter_group" "main" {
  name_prefix = "${local.name}-docdb-"
  family      = "docdb5.0"
  parameter {
    name  = "tls"
    value = "enabled"
  }
  parameter {
    name  = "audit_logs"
    value = "enabled"
  }
  parameter {
    name  = "profiler"
    value = "enabled"
  }
}

resource "aws_docdb_subnet_group" "main" {
  name_prefix = "${local.name}-"
  subnet_ids  = module.vpc.database_subnets
}

resource "aws_docdb_cluster" "main" {
  cluster_identifier              = "${local.name}-docdb"
  engine                          = "docdb"
  engine_version                  = "5.0.0"
  master_username                 = "ct_root"
  manage_master_user_password     = true
  storage_encrypted               = true
  kms_key_id                      = aws_kms_key.main.arn
  db_subnet_group_name            = aws_docdb_subnet_group.main.name
  vpc_security_group_ids          = [aws_security_group.docdb.id]
  db_cluster_parameter_group_name = aws_docdb_cluster_parameter_group.main.name
  backup_retention_period         = var.environment == "prod" ? 35 : 7
  deletion_protection             = var.environment == "prod"
  skip_final_snapshot             = var.environment != "prod"
  final_snapshot_identifier       = "${local.name}-docdb-final"
  enabled_cloudwatch_logs_exports = ["audit", "profiler"]
}

resource "aws_docdb_cluster_instance" "main" {
  count              = var.environment == "prod" ? 2 : 1
  identifier         = "${local.name}-docdb-${count.index}"
  cluster_identifier = aws_docdb_cluster.main.id
  instance_class     = var.environment == "prod" ? "db.r6g.large" : "db.t4g.medium"
}

# ------------------------------------------------------ application secrets
ephemeral "random_password" "app" {
  for_each = toset(["auth_db", "trading_db", "mongo_audit", "mongo_trading", "internal_token", "audit_hmac"])
  length   = 48
  special  = false
}

ephemeral "tls_private_key" "jwt" {
  algorithm   = "ECDSA"
  ecdsa_curve = "P256"
}

resource "aws_secretsmanager_secret" "app" {
  name_prefix             = "${local.name}/app-"
  description             = "CareTrading application secrets"
  kms_key_id              = aws_kms_key.main.arn
  recovery_window_in_days = 30
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string_wo = jsonencode({
    AUTH_DB_PASSWORD       = ephemeral.random_password.app["auth_db"].result
    TRADING_DB_PASSWORD    = ephemeral.random_password.app["trading_db"].result
    MONGO_AUDIT_PASSWORD   = ephemeral.random_password.app["mongo_audit"].result
    MONGO_TRADING_PASSWORD = ephemeral.random_password.app["mongo_trading"].result
    INTERNAL_SERVICE_TOKEN = ephemeral.random_password.app["internal_token"].result
    AUDIT_HMAC_KEY         = ephemeral.random_password.app["audit_hmac"].result
    JWT_PRIVATE_KEY        = ephemeral.tls_private_key.jwt.private_key_pem_pkcs8
  })
  secret_string_wo_version = var.secrets_version
}
