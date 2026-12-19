# ECR and the two App Runner services that run the same image:
#   api    - node dist/main.js   (HTTP API)
#   worker - node dist/worker.js (SQS consumers; answers /health only)

data "aws_caller_identity" "current" {}

resource "aws_ecr_repository" "backend" {
  name                 = "sia-${var.env}-backend"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
  encryption_configuration { encryption_type = "KMS" }
}

resource "aws_ecr_lifecycle_policy" "backend" {
  repository = aws_ecr_repository.backend.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 30 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 30 }
      action       = { type = "expire" }
    }]
  })
}

# ── IAM ────────────────────────────────────────────────────────────────────────
# Lets App Runner pull from ECR.
resource "aws_iam_role" "apprunner_access" {
  name = "sia-${var.env}-apprunner-access"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "build.apprunner.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "apprunner_access" {
  role       = aws_iam_role.apprunner_access.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSAppRunnerServicePolicyForECRAccess"
}

# What the running containers may do: their bucket, their queues, their secrets. Nothing else.
resource "aws_iam_role" "apprunner_instance" {
  name = "sia-${var.env}-apprunner-instance"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "tasks.apprunner.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

data "aws_iam_policy_document" "instance" {
  statement {
    sid       = "DocumentsObjects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:AbortMultipartUpload"]
    resources = ["${aws_s3_bucket.documents.arn}/*"]
  }
  statement {
    sid       = "DocumentsBucket"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.documents.arn]
  }
  statement {
    sid = "Queues"
    actions = [
      "sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage",
      "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes", "sqs:GetQueueUrl",
    ]
    resources = [for q in aws_sqs_queue.main : q.arn]
  }
  statement {
    sid       = "Secrets"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [for s in aws_secretsmanager_secret.app : s.arn]
  }
  statement {
    sid       = "Kms"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [aws_kms_key.data.arn]
  }
}

resource "aws_iam_role_policy" "instance" {
  role   = aws_iam_role.apprunner_instance.id
  policy = data.aws_iam_policy_document.instance.json
}

# ── Services ───────────────────────────────────────────────────────────────────
locals {
  image = "${aws_ecr_repository.backend.repository_url}:${var.image_tag}"

  # Same names as BE-backend/src/config/env.schema.ts. No endpoints: the SDK uses AWS's.
  plain_env = merge({
    NODE_ENV                    = "production"
    AWS_REGION                  = var.region
    S3_BUCKET_DOCUMENTS         = aws_s3_bucket.documents.bucket
    SQS_QUEUE_URL_NOTIFICATIONS = aws_sqs_queue.main["notifications"].url
    SQS_QUEUE_URL_JOBS          = aws_sqs_queue.main["jobs"].url
    MAIL_FROM                   = var.mail_from
    CORS_ORIGINS                = join(",", var.frontend_origins)
    TRUST_PROXY                 = "1"
    SWAGGER_ENABLED             = var.env == "prod" ? "false" : "true"
  }, var.extra_env)

  secret_env = { for name, s in aws_secretsmanager_secret.app : name => s.arn }

  services = {
    api = {
      command = "node dist/main.js"
      cpu     = var.api_cpu
      memory  = var.api_memory
      min     = var.api_min_instances
      max     = var.api_max_instances
      env     = local.plain_env
      health  = "/ready"
      is_api  = true
    }
    worker = {
      command = "node dist/worker.js"
      cpu     = var.worker_cpu
      memory  = var.worker_memory
      min     = 1
      max     = 1
      env     = merge(local.plain_env, { QUEUE_CONSUMERS_ENABLED = "true" })
      health  = "/health"
      is_api  = false
    }
  }
}

resource "aws_apprunner_auto_scaling_configuration_version" "service" {
  for_each                        = local.services
  auto_scaling_configuration_name = "sia-${var.env}-${each.key}"
  min_size                        = each.value.min
  max_size                        = each.value.max
  max_concurrency                 = 100
}

resource "aws_apprunner_service" "service" {
  for_each     = local.services
  service_name = "sia-${var.env}-${each.key}"

  source_configuration {
    auto_deployments_enabled = false
    authentication_configuration { access_role_arn = aws_iam_role.apprunner_access.arn }
    image_repository {
      image_identifier      = local.image
      image_repository_type = "ECR"
      image_configuration {
        port                          = "3000"
        start_command                 = each.value.command
        runtime_environment_variables = each.value.env
        runtime_environment_secrets   = local.secret_env
      }
    }
  }

  instance_configuration {
    cpu               = each.value.cpu
    memory            = each.value.memory
    instance_role_arn = aws_iam_role.apprunner_instance.arn
  }

  health_check_configuration {
    protocol            = "HTTP"
    path                = each.value.health
    interval            = 10
    timeout             = 5
    healthy_threshold   = 1
    unhealthy_threshold = 5
  }

  auto_scaling_configuration_arn = aws_apprunner_auto_scaling_configuration_version.service[each.key].arn

  network_configuration {
    ingress_configuration { is_publicly_accessible = each.value.is_api }
    egress_configuration {
      egress_type       = var.static_egress ? "VPC" : "DEFAULT"
      vpc_connector_arn = var.static_egress ? aws_apprunner_vpc_connector.egress[0].arn : null
    }
  }

  observability_configuration {
    observability_enabled = false # traces go to NestJS Observe
  }

  lifecycle {
    # CI rolls out new images (backend-deploy.yml); Terraform only creates the service.
    ignore_changes = [source_configuration[0].image_repository[0].image_identifier]
  }

  depends_on = [aws_iam_role_policy_attachment.apprunner_access]
}
