variable "env" {
  description = "Environment name (dev, prod). Part of every resource name."
  type        = string
}

variable "region" {
  type = string
}

variable "image_tag" {
  description = "ECR image tag for the first deployment. Later deployments come from CI (backend-deploy.yml), so Terraform ignores changes to it."
  type        = string
  default     = "bootstrap"
}

variable "frontend_origins" {
  description = "Browser origins allowed by the API (CORS) and by the bucket (presigned uploads)."
  type        = list(string)
}

variable "mail_domain" {
  description = "Domain verified in SES for sending email (DKIM records are output for DNS). Null to skip."
  type        = string
  default     = null
}

variable "mail_from" {
  description = "From header, an address on mail_domain, e.g. \"SIA <no-reply@example.org>\"."
  type        = string
}

variable "api_cpu" {
  type    = string
  default = "1024"
}

variable "api_memory" {
  type    = string
  default = "2048"
}

variable "api_min_instances" {
  type    = number
  default = 1
}

variable "api_max_instances" {
  type    = number
  default = 3
}

variable "worker_cpu" {
  type    = string
  default = "512"
}

variable "worker_memory" {
  type    = string
  default = "1024"
}

variable "static_egress" {
  description = <<-EOT
    Route App Runner traffic through a VPC with a NAT gateway, giving a fixed public IP to allow in
    MongoDB Atlas's IP access list. Costs a NAT gateway (~USD 35/month plus data). Without it,
    App Runner egress IPs aren't fixed, and Atlas must allow a wider range.
  EOT
  type        = bool
  default     = false
}

variable "alarm_email" {
  description = "Email subscribed to the alarm topic (confirm the subscription email). Null to skip."
  type        = string
  default     = null
}

variable "extra_env" {
  description = "Extra plain (non-secret) environment variables for both services."
  type        = map(string)
  default     = {}
}
