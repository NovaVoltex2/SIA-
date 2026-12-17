# SIA Infrastructure

Terraform for SIA's AWS resources. Not written yet; the planned layout:

- `bootstrap/`: Terraform state bucket and the GitHub OIDC role (applied once by hand).
- `envs/dev/`, `envs/prod/`: App Runner (API + worker), ECR, S3, SQS + DLQs, SES, Secrets Manager, IAM, CloudWatch, and the WuzAPI EC2 instance for the WhatsApp MVP.

See Phase 5 in [`../BE-backend/docs/IMPLEMENTATION_PLAN.md`](../BE-backend/docs/IMPLEMENTATION_PLAN.md).
