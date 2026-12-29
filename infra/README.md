# SIA infrastructure (Terraform)

The AWS side of what `docker-compose.yml` emulates locally ([`docs/INFRASTRUCTURE_PLAN.md`](../docs/INFRASTRUCTURE_PLAN.md)).
The app reads the same environment variables in both places ([`docs/AWS_MIGRATION_GUIDE.md`](../docs/AWS_MIGRATION_GUIDE.md)).

```
infra/
  local/            docker-compose helpers (ElasticMQ config, health check)
  bootstrap/        state bucket + GitHub OIDC deploy role   (applied once, by hand)
  modules/sia/      everything an environment needs
  envs/dev, prod/   one module call each, remote state in the bootstrap bucket
```

What `modules/sia` creates:

| Resource | Notes |
| --- | --- |
| S3 `sia-documents-<env>-<account>` | Private (Block Public Access, owner-enforced), SSE-KMS, versioning, TLS only, CORS for `frontend_origins`, abort incomplete uploads after 1 day |
| SQS `sia-<env>-notifications`, `sia-<env>-jobs` + DLQs | Redrive after 5 receives (as locally), SSE, 20 s long polling |
| ECR `sia-<env>-backend` | Immutable tags, scan on push, keeps 30 images |
| App Runner `sia-<env>-api` | `node dist/main.js`, public, health check `/ready` |
| App Runner `sia-<env>-worker` | `node dist/worker.js`, private, 1 instance, health check `/health`, `QUEUE_CONSUMERS_ENABLED=true` |
| IAM | ECR access role; instance role limited to its bucket, queues, secrets and KMS key |
| Secrets Manager `sia/<env>/*` | Created **empty**: `MONGODB_URI`, `AUTH_ACCESS_TOKEN_KEY`, `DATA_ENCRYPTION_KEY`, `SMTP_URL`, `GEMINI_API_KEY`, `OBSERVE_APP_KEY`, `OBSERVE_APP_SECRET` |
| SES domain identity | Optional (`mail_domain`); outputs DKIM tokens for DNS |
| CloudWatch + SNS | DLQ not empty, queue backlog older than 15 min, API 5xx; optional email subscription |
| VPC + NAT + VPC connector | Optional (`static_egress`): fixed egress IP for MongoDB Atlas's access list |

The WuzAPI EC2 instance (WhatsApp MVP) is added with the WhatsApp channel.

## First-time setup (needs an AWS account and an administrator)

1. **Bootstrap** (once per account):
   ```bash
   cd infra/bootstrap
   terraform init
   terraform apply -var github_repository=NovaVoltex2/SIA-
   ```
   Keep `terraform.tfstate` from this folder somewhere safe (it is gitignored).
2. **Environment**: put the `state_bucket` output into `envs/<env>/backend.tf`, copy
   `terraform.tfvars.example` to `terraform.tfvars`, then:
   ```bash
   cd infra/envs/dev
   terraform init
   terraform apply -target=module.sia.aws_ecr_repository.backend   # the image must exist first
   ```
3. **First image**: build and push `BE-backend` to the ECR repository with the tag `bootstrap`
   (`docker build`, `aws ecr get-login-password | docker login`, `docker push`).
4. **Secrets**: give each `sia/<env>/*` secret a value (`aws secretsmanager put-secret-value`).
   Generate new keys (`openssl rand -base64 32`); never reuse development ones. Back up
   `DATA_ENCRYPTION_KEY`. `SMTP_URL` needs SES SMTP credentials, created in the SES console.
5. `terraform apply` (everything else). Then add the DKIM CNAMEs from `ses_dkim_tokens` to DNS,
   allow `egress_ip` (or App Runner's range) in MongoDB Atlas, and confirm the alarm email.
6. **CI deploys**: set the repository variables listed at the top of
   `.github/workflows/backend-deploy.yml`. Pushes to `main` then build, scan, push and deploy.

## Checks without AWS

```bash
terraform fmt -recursive -check
terraform -chdir=envs/dev init -backend=false && terraform -chdir=envs/dev validate
tflint --chdir=modules/sia --config=$PWD/.tflint.hcl
```

`infra-ci.yml` runs these on every pull request that touches `infra/`. Plans and applies are
run by people, never by CI.
