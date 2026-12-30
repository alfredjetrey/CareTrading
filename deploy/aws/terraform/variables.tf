variable "region" {
  description = "AWS region. ca-central-1 keeps data in Canada (PIPEDA / provincial data-residency expectations)."
  type        = string
  default     = "ca-central-1"
}

variable "environment" {
  description = "Environment name (dev | staging | prod)."
  type        = string
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be dev, staging or prod."
  }
}

variable "exposure" {
  description = <<-EOT
    How the application is reached:
      public   - internet-facing: CloudFront (Shield) -> WAF -> public ALB.
      intranet - corporate network only: internal ALB reachable via VPN / Direct Connect / Transit Gateway.
  EOT
  type        = string
  default     = "public"
  validation {
    condition     = contains(["public", "intranet"], var.exposure)
    error_message = "exposure must be public or intranet."
  }
}

variable "allow_external_users" {
  description = "Intranet mode only: let authorised external users (partners, remote staff without VPN) in through AWS Verified Access (zero-trust, identity + device posture per request)."
  type        = bool
  default     = false
}

variable "domain_name" {
  description = "FQDN users browse to, e.g. trade.caretrading.example"
  type        = string
}

variable "acm_certificate_arn" {
  description = "ACM certificate (in var.region) for the ALB / Verified Access endpoint."
  type        = string
}

variable "cloudfront_certificate_arn" {
  description = "ACM certificate in us-east-1 for CloudFront (public mode only)."
  type        = string
  default     = ""
}

variable "intranet_cidrs" {
  description = "Corporate CIDRs allowed to reach the internal ALB (intranet mode)."
  type        = list(string)
  default     = ["10.0.0.0/8"]
}

variable "vpc_cidr" {
  type    = string
  default = "10.42.0.0/16"
}

variable "image_tag" {
  description = "Immutable image tag (git SHA) deployed by CI/CD."
  type        = string
}

variable "alert_email" {
  description = "Security / operations alert recipient (distribution list, not a person)."
  type        = string
}

variable "oidc_issuer" {
  description = "Corporate IdP OIDC issuer for Verified Access (e.g. Entra ID / Okta)."
  type        = string
  default     = ""
}

variable "oidc_client_id" {
  type    = string
  default = ""
}

variable "oidc_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

# ---- Application single sign-on (separate app registration from Verified Access).
variable "app_sso_issuer" {
  description = "OIDC issuer for signing in to CareTrading itself. Empty = SSO off."
  type        = string
  default     = ""
  validation {
    condition     = var.app_sso_issuer == "" || startswith(var.app_sso_issuer, "https://")
    error_message = "app_sso_issuer must use https."
  }
}

variable "app_sso_client_id" {
  type    = string
  default = ""
}

variable "app_sso_client_secret_arn" {
  description = "Secrets Manager secret (encrypted with a key the execution role can use) holding the client secret. Empty = public client with PKCE."
  type        = string
  default     = ""
}

variable "secrets_version" {
  description = "Increment to rotate generated application secrets (write-only attributes)."
  type        = number
  default     = 1
}
