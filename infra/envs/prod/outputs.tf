output "api_url" { value = module.sia.api_url }
output "service_arns" { value = module.sia.service_arns }
output "ecr_repository_url" { value = module.sia.ecr_repository_url }
output "documents_bucket" { value = module.sia.documents_bucket }
output "queue_urls" { value = module.sia.queue_urls }
output "secret_names" { value = module.sia.secret_names }
output "ses_dkim_tokens" { value = module.sia.ses_dkim_tokens }
output "egress_ip" { value = module.sia.egress_ip }
