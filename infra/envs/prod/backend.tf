# Remote state in the bootstrap bucket, with S3-native locking (Terraform >= 1.10).
# Replace ACCOUNT_ID with the account id (bootstrap output state_bucket gives the full name).
terraform {
  backend "s3" {
    bucket       = "sia-terraform-state-ACCOUNT_ID"
    key          = "envs/prod/terraform.tfstate"
    region       = "eu-west-1"
    encrypt      = true
    use_lockfile = true
  }
}
