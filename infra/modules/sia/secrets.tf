# Secrets Manager entries. Terraform creates them EMPTY: people put the values in
# (aws secretsmanager put-secret-value ...), so no secret ever sits in Terraform state or git.
# App Runner injects them as environment variables; a deployment fails until each has a value.

locals {
  # env var name => required for the app to start
  secrets = {
    MONGODB_URI           = true
    AUTH_ACCESS_TOKEN_KEY = true
    DATA_ENCRYPTION_KEY   = true
    SMTP_URL              = true
    GEMINI_API_KEY        = true # the default AI provider; see BE-backend/docs/AI_PROVIDERS.md for others
    OBSERVE_APP_KEY       = false
    OBSERVE_APP_SECRET    = false
  }
}

resource "aws_secretsmanager_secret" "app" {
  for_each                = local.secrets
  name                    = "sia/${var.env}/${each.key}"
  kms_key_id              = aws_kms_key.data.arn
  recovery_window_in_days = var.env == "prod" ? 30 : 7
}
