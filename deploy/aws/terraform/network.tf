# =============================================================================
# Network: 3 tiers x 2 AZs
#   public   : ALB + NAT only (no workloads)
#   private  : ECS Fargate tasks (no public IPs)
#   database : RDS / DocumentDB (no route to the internet at all)
# VPC endpoints keep AWS API traffic (ECR, Secrets Manager, Logs, KMS) off the internet.
# =============================================================================
data "aws_availability_zones" "available" { state = "available" }

locals {
  name = "caretrading-${var.environment}"
  azs  = slice(data.aws_availability_zones.available.names, 0, 2)
}

module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 6.0"

  name             = local.name
  cidr             = var.vpc_cidr
  azs              = local.azs
  public_subnets   = [for i, _ in local.azs : cidrsubnet(var.vpc_cidr, 8, i)]
  private_subnets  = [for i, _ in local.azs : cidrsubnet(var.vpc_cidr, 8, i + 10)]
  database_subnets = [for i, _ in local.azs : cidrsubnet(var.vpc_cidr, 8, i + 20)]

  create_database_subnet_group           = true
  create_database_subnet_route_table     = true
  create_database_internet_gateway_route = false
  create_database_nat_gateway_route      = false

  enable_nat_gateway     = true
  one_nat_gateway_per_az = var.environment == "prod" # HA in prod, cost-optimised elsewhere
  single_nat_gateway     = var.environment != "prod"

  enable_dns_hostnames = true
  enable_dns_support   = true

  # Lock down the default security group (no rules = no traffic).
  manage_default_security_group  = true
  default_security_group_ingress = []
  default_security_group_egress  = []

  # VPC Flow Logs for forensics / anomaly detection (GuardDuty also consumes them).
  enable_flow_log                                 = true
  create_flow_log_cloudwatch_log_group            = true
  create_flow_log_cloudwatch_iam_role             = true
  flow_log_max_aggregation_interval               = 60
  flow_log_cloudwatch_log_group_retention_in_days = 365
  flow_log_cloudwatch_log_group_kms_key_id        = aws_kms_key.main.arn
}

# Interface endpoints so private tasks reach AWS APIs without traversing the internet.
resource "aws_security_group" "endpoints" {
  name_prefix = "${local.name}-vpce-"
  vpc_id      = module.vpc.vpc_id
  description = "VPC interface endpoints - HTTPS from VPC only"
  ingress {
    description = "HTTPS from VPC"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }
}

resource "aws_vpc_endpoint" "interface" {
  for_each            = toset(["ecr.api", "ecr.dkr", "logs", "secretsmanager", "kms", "sts"])
  vpc_id              = module.vpc.vpc_id
  service_name        = "com.amazonaws.${var.region}.${each.key}"
  vpc_endpoint_type   = "Interface"
  subnet_ids          = module.vpc.private_subnets
  security_group_ids  = [aws_security_group.endpoints.id]
  private_dns_enabled = true
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = module.vpc.vpc_id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = module.vpc.private_route_table_ids
}
