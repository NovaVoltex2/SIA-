# SIA prod environment. Apply by hand (people own infrastructure changes; CI only deploys images):
#   cd infra/envs/prod && terraform init && terraform apply
# Before the first apply, set the state bucket in backend.tf (output of infra/bootstrap).

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.0, < 7.0"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "sia", ManagedBy = "terraform", Env = "prod" }
  }
}

module "sia" {
  source = "../../modules/sia"

  env              = "prod"
  region           = var.region
  frontend_origins = var.frontend_origins
  mail_domain      = var.mail_domain
  mail_from        = var.mail_from
  alarm_email      = var.alarm_email
  static_egress    = var.static_egress

  api_min_instances = 1
  api_max_instances = 3
}
