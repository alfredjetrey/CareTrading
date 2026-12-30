---
name: caretrading-deploy
description: Use when deploying CareTrading to AWS or Azure, changing infrastructure (network, WAF, ECS, databases, secrets), choosing public vs intranet exposure, or editing CI/CD workflows.
---

# Deploying CareTrading

## Choose an exposure mode (same choices as the interactive diagram)
| Mode | Terraform vars | Edge | When to use |
|---|---|---|---|
| Public website | `exposure = "public"` | CloudFront + Shield → WAF → internet-facing ALB restricted to CloudFront | Customer-facing service |
| Intranet only | `exposure = "intranet"` | VPN / Direct Connect / TGW → WAF → **internal** ALB (corporate CIDRs) | Employee-only tool |
| Intranet + external users | `exposure = "intranet"`, `allow_external_users = true` | adds **AWS Verified Access** (OIDC IdP + Cedar group policy) | Partners or remote staff without VPN |

## AWS (Terraform)
One-time prerequisites:
1. An S3 state bucket (versioned, SSE-KMS).
2. An IAM role trusted by GitHub OIDC for this repository and environment.
3. ACM certificates: one in the region, and one in `us-east-1` for CloudFront.

```powershell
cd deploy/aws/terraform
```
```powershell
terraform init -backend-config=backend.hcl
```
```powershell
terraform plan -var-file=staging.tfvars -var="image_tag=<git-sha>"
```

What gets created:
- A VPC with 3 subnet tiers, VPC endpoints and flow logs.
- KMS, a WAF with Bot Control, ATP and rate rules, GuardDuty and Security Hub.
- RDS PostgreSQL 17 and DocumentDB, both encrypted, TLS-only and using AWS-managed master secrets.
- ECR repositories with immutable tags and scan on push.
- An ECS Fargate cluster (arm64), Cloud Map service discovery, the ALB, autoscaling, CloudWatch alarms and SNS.

Secrets: app secrets are produced by `ephemeral` resources and stored with `secret_string_wo`, so they **never enter state**. To rotate them, bump `secrets_version`, apply, run `db-init`, then redeploy the services.

Migrations run in CI as a one-shot ECS task (`db_init_task_definition`) **before** the services roll.

## Azure (Bicep)
`deploy/azure/main.bicep` gives the equivalent design: Container Apps (internal environment for intranet), PostgreSQL Flexible Server with private access, Cosmos DB for MongoDB behind a private endpoint, Key Vault (RBAC, purge protection), Log Analytics, and a Front Door WAF policy.

Before the first deploy, store these secrets in Key Vault: `INTERNAL-SERVICE-TOKEN`, `JWT-PRIVATE-KEY`, `AUTH-DB-PASSWORD`, `TRADING-DB-PASSWORD`, `MONGO-URL`, `AUDIT-HMAC-KEY`.

To finish the public mode, attach the WAF policy to a Front Door profile and add a route to the `web` app. Intranet users reach the internal environment through ExpressRoute or VPN. Use Entra Private Access for external users.

## CI/CD (GitHub Actions)
- `ci.yml` is the merge gate. Make it a **required status check** in branch protection.
- `deploy-aws.yml` deploys staging automatically after a green CI on `main`. Production deploys come from `workflow_dispatch` into the protected `prod` environment, which needs reviewers.
- Never add long-lived cloud keys to repository secrets. Use OIDC (`id-token: write`) only.

## Rollback
The ECS circuit breaker rolls back failed deployments automatically. For a manual rollback, re-run the deploy with the previous `image_tag` (the images are immutable). Database migrations must stay backward compatible for one release: expand first, contract later.

## Validation status
This code is a reference design. It has not been applied to a live account. Run `terraform validate` and `plan` in a sandbox account and review the costs (NAT gateways, WAF Bot Control / ATP and DocumentDB are the main drivers) before production use.
