output "app_url" {
  description = "Where users reach the application."
  value = var.exposure == "public" ? "https://${var.domain_name} (CNAME -> ${try(aws_cloudfront_distribution.main[0].domain_name, "")})" : (
    local.verified_access ? "https://${var.domain_name} (CNAME -> ${try(aws_verifiedaccess_endpoint.app[0].endpoint_domain, "")})" : "https://${var.domain_name} (internal ALB ${aws_lb.main.dns_name})"
  )
}

output "ecs_cluster" { value = aws_ecs_cluster.main.name }
output "ecr_repositories" { value = { for k, r in aws_ecr_repository.repo : k => r.repository_url } }
output "db_init_task_definition" { value = aws_ecs_task_definition.db_init.arn }
output "private_subnets" { value = module.vpc.private_subnets }
output "services_security_group" { value = aws_security_group.services.id }
output "alerts_topic" { value = aws_sns_topic.alerts.arn }
