# One-time bootstrap, applied by hand with an administrator's credentials:
#   - the S3 bucket that holds Terraform state for envs/dev and envs/prod (native S3 locking)
#   - GitHub Actions OIDC: a role the deploy workflow assumes, without long-lived keys
#
#   cd infra/bootstrap && terraform init && terraform apply -var github_repository=OWNER/REPO
#
# Its own state stays local (terraform.tfstate here, gitignored): keep a copy somewhere safe.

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
    tags = { Project = "sia", ManagedBy = "terraform", Stack = "bootstrap" }
  }
}

variable "region" {
  type    = string
  default = "eu-west-1"
}

variable "github_repository" {
  description = "owner/name of the GitHub repository allowed to deploy, e.g. NovaVoltex2/SIA-"
  type        = string
}

variable "deploy_branches" {
  description = "Branches whose workflows may assume the deploy role."
  type        = list(string)
  default     = ["main"]
}

data "aws_caller_identity" "current" {}

locals {
  state_bucket = "sia-terraform-state-${data.aws_caller_identity.current.account_id}"
}

# ── Terraform state ────────────────────────────────────────────────────────────
resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket
  lifecycle { prevent_destroy = true }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "state_tls_only" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# ── GitHub Actions OIDC ────────────────────────────────────────────────────────
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "github_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = [for b in var.deploy_branches : "repo:${var.github_repository}:ref:refs/heads/${b}"]
    }
  }
}

# Deploys only: push images to ECR and roll App Runner services onto them.
# Infrastructure changes (terraform apply) stay with people, not CI.
resource "aws_iam_role" "github_deploy" {
  name               = "sia-github-deploy"
  assume_role_policy = data.aws_iam_policy_document.github_trust.json
}

data "aws_iam_policy_document" "github_deploy" {
  statement {
    sid       = "EcrAuth"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:CompleteLayerUpload",
      "ecr:DescribeImages", "ecr:InitiateLayerUpload", "ecr:PutImage", "ecr:UploadLayerPart",
    ]
    resources = ["arn:aws:ecr:${var.region}:${data.aws_caller_identity.current.account_id}:repository/sia-*"]
  }
  statement {
    sid       = "AppRunnerDeploy"
    actions   = ["apprunner:DescribeService", "apprunner:UpdateService", "apprunner:ListOperations", "apprunner:DescribeOperation"]
    resources = ["arn:aws:apprunner:${var.region}:${data.aws_caller_identity.current.account_id}:service/sia-*"]
  }
  statement {
    sid       = "AppRunnerList"
    actions   = ["apprunner:ListServices"]
    resources = ["*"]
  }
  statement {
    sid       = "PassAppRunnerRoles"
    actions   = ["iam:PassRole"]
    resources = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/sia-*-apprunner-*"]
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["apprunner.amazonaws.com", "build.apprunner.amazonaws.com", "tasks.apprunner.amazonaws.com"]
    }
  }
}

resource "aws_iam_role_policy" "github_deploy" {
  role   = aws_iam_role.github_deploy.id
  policy = data.aws_iam_policy_document.github_deploy.json
}

output "state_bucket" {
  description = "Put this in envs/*/backend.tf (bucket = ...)."
  value       = aws_s3_bucket.state.bucket
}

output "github_deploy_role_arn" {
  description = "GitHub Actions variable AWS_ROLE_ARN."
  value       = aws_iam_role.github_deploy.arn
}
