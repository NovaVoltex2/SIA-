output "api_url" {
  value = "https://${aws_apprunner_service.service["api"].service_url}"
}

output "service_arns" {
  description = "For the deploy workflow (APP_RUNNER_API_ARN, APP_RUNNER_WORKER_ARN)."
  value       = { for k, s in aws_apprunner_service.service : k => s.arn }
}

output "ecr_repository_url" {
  description = "GitHub Actions variable ECR_REPOSITORY is the name part."
  value       = aws_ecr_repository.backend.repository_url
}

output "documents_bucket" {
  value = aws_s3_bucket.documents.bucket
}

output "queue_urls" {
  value = { for k, q in aws_sqs_queue.main : k => q.url }
}

output "secret_names" {
  description = "Put a value in each before the first deployment."
  value       = [for s in aws_secretsmanager_secret.app : s.name]
}

output "ses_dkim_tokens" {
  description = "Create CNAME <token>._domainkey.<domain> -> <token>.dkim.amazonses.com for each."
  value       = var.mail_domain == null ? [] : aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens
}

output "egress_ip" {
  description = "Allow this IP in MongoDB Atlas (only with static_egress)."
  value       = var.static_egress ? aws_eip.nat[0].public_ip : null
}
