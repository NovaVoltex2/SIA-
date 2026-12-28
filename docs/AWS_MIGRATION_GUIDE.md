# Moving from the local emulators to AWS

The application needs **no code changes** to run on AWS: every AWS-facing value is an
environment variable. This guide lists what to create in AWS and which variables change.
The Terraform that creates these resources lives in `infra/` (Phase 5).

## 1. Resources to create (Terraform)

| Local | AWS | Settings |
| --- | --- | --- |
| RustFS bucket `sia-documents-dev` | S3 bucket, e.g. `sia-documents-prod` | Block Public Access on; SSE-KMS default encryption; versioning; CORS for the frontend origin (GET, PUT, HEAD); lifecycle rule for incomplete multipart uploads |
| ElasticMQ `sia-notifications` + DLQ | SQS standard queue + DLQ | Redrive `maxReceiveCount` 5; visibility timeout 60 s; DLQ retention 14 days; CloudWatch alarm on DLQ depth > 0 |
| ElasticMQ `sia-jobs` + DLQ | SQS standard queue + DLQ | Same |
| Mailpit | SES domain identity (DKIM, SPF, DMARC) + SMTP credentials | Request production access (leave the sandbox) |
| `.env` secrets | Secrets Manager | `AUTH_ACCESS_TOKEN_KEY`, `DATA_ENCRYPTION_KEY`, `MONGODB_URI`, `SMTP_URL`, Observe keys; injected into App Runner as environment variables |
| Docker image | ECR repository + App Runner services (API, worker) | Instance role with access only to its bucket, queues, secrets and SES |
| MongoDB Atlas Local | MongoDB Atlas cluster | Network access from App Runner's egress (VPC connector + NAT, or Atlas private endpoint) |

## 2. Environment variables

| Variable | Local value | AWS value |
| --- | --- | --- |
| `AWS_REGION` | `eu-west-1` | Region of the resources (`eu-west-1`, plan decision D6) |
| `AWS_ENDPOINT_URL_S3` | `http://127.0.0.1:9000` | **Unset** |
| `AWS_ENDPOINT_URL_SQS` | `http://127.0.0.1:9324` | **Unset** |
| `S3_FORCE_PATH_STYLE` | `true` | **Unset** (or `false`) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | `sialocal` / `sialocalsecret` | **Unset**: the App Runner instance role provides credentials through the SDK's default chain |
| `S3_BUCKET_DOCUMENTS` | `sia-documents-dev` | The production bucket name |
| `SQS_QUEUE_URL_NOTIFICATIONS` | `http://127.0.0.1:9324/000000000000/sia-notifications` | `https://sqs.eu-west-1.amazonaws.com/<account-id>/sia-notifications` |
| `SQS_QUEUE_URL_JOBS` | `http://127.0.0.1:9324/000000000000/sia-jobs` | `https://sqs.eu-west-1.amazonaws.com/<account-id>/sia-jobs` |
| `SMTP_URL` | `smtp://127.0.0.1:1025` | `smtps://<ses-smtp-user>:<ses-smtp-password>@email-smtp.eu-west-1.amazonaws.com:465` (a secret) |
| `MAIL_FROM` | `SIA <no-reply@sia.local>` | An address on the verified SES domain |
| `MONGODB_URI` | Atlas Local | Atlas connection string (a secret) |
| `NODE_ENV` | `development` | `production` |

`pnpm run infra:init` refuses to run without local endpoints: in AWS, Terraform owns the resources.

## 3. Checklist

1. Apply Terraform (state bucket and GitHub OIDC role first, see the plan §9.2).
2. Put the secrets in Secrets Manager. **Generate new values** for `AUTH_ACCESS_TOKEN_KEY` and
   `DATA_ENCRYPTION_KEY`; never reuse development keys. Back up `DATA_ENCRYPTION_KEY`: without
   it the encrypted case data can't be read.
3. Verify the SES domain and request production access.
4. Deploy the image to App Runner with the variables above. `/health` is the liveness check
   and `/ready` the readiness check (MongoDB ping).
5. Smoke test: sign in, create a request with an attachment (presigned upload to S3), check
   that a notification email arrives (SES) and that the queues drain (CloudWatch
   `ApproximateNumberOfMessagesVisible`).

## 4. Behaviour that differs from the emulators

See "Differences from AWS" in [INFRASTRUCTURE_PLAN.md](INFRASTRUCTURE_PLAN.md): IAM
least-privilege errors (`AccessDenied`) show up only in AWS, so test each deployment's role
policies with the smoke test above; SES starts in the sandbox; SQS is durable and throttled.
