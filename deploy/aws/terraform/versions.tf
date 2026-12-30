# =============================================================================
# CareTrading - AWS infrastructure (Terraform)
# Remote state: S3 (SSE-KMS, versioned) with native S3 lockfile.
#   terraform init -backend-config=backend.hcl
# =============================================================================
terraform {
  required_version = ">= 1.11.0" # write-only attributes + ephemeral resources keep secrets OUT of state

  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.7" }
    tls    = { source = "hashicorp/tls", version = "~> 4.1" }
  }

  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project            = "caretrading"
      Environment        = var.environment
      ManagedBy          = "terraform"
      DataClassification = "confidential"
    }
  }
}
