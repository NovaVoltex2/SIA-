# Infrastructure plan: local AWS emulation

The backend runs locally against emulators that speak the real AWS APIs. The application code
is identical in every environment: endpoints, regions, bucket and queue names, and credentials
come from environment variables (`BE-backend/src/config/env.schema.ts`), and only those change
when moving to AWS ([AWS_MIGRATION_GUIDE.md](AWS_MIGRATION_GUIDE.md)).

## Service mapping

| AWS service (production) | Used for | Local stand-in (`docker-compose.yml`) | Port(s) |
| --- | --- | --- | --- |
| MongoDB Atlas (not AWS) | All application data, Vector Search (RAG) | `mongodb/mongodb-atlas-local:8` | 27017 |
| S3 | Attachments, knowledge documents (private bucket, presigned URLs) | **RustFS** (`rustfs/rustfs`) | 9000 (API), 9001 (console) |
| SQS (+ DLQs) | Notification delivery, background jobs | **ElasticMQ** (`softwaremill/elasticmq-native`) | 9324 (API), 9325 (stats UI) |
| SES (SMTP interface) | Email | **Mailpit** (`axllent/mailpit`) | 1025 (SMTP), 8025 (inbox UI) |
| Secrets Manager | Secrets in production | Not emulated: App Runner injects secrets as environment variables, so the app reads env vars everywhere (`.env` locally) | – |
| App Runner / ECR | Running the API and worker containers | `docker build` of `BE-backend/Dockerfile`; locally `pnpm run start:dev` | 3000 |
| CloudWatch | Logs, metrics, alarms | JSON logs on stdout (the same format App Runner ships to CloudWatch); traces via NestJS Observe | – |
| EC2 (WuzAPI) | WhatsApp MVP gateway | Added with the WhatsApp channel (Phase 4) | – |

Not used, so not emulated: Lambda, DynamoDB, RDS, ElastiCache, API Gateway, Cognito, SNS,
EventBridge. Sign-in is `@nestjs/authentication` on MongoDB, and queues are SQS (plan decision D3).

### Why these emulators

- **RustFS** for S3. MinIO stopped publishing free Docker images in 2025, and LocalStack's
  current images need an account token. RustFS is Apache-2.0, checks credentials and presigned
  URL signatures (anonymous requests get 403, tampered signatures fail), and supports path-style
  addressing and bucket CORS. Its region is set to `eu-west-1`, so bucket location constraints
  behave as in production.
- **ElasticMQ** for SQS: the SQS API, including redrive policies to dead-letter queues and
  long polling.
- **Mailpit** for SES. Production sends through SES's SMTP endpoint, so the same SMTP transport
  is used locally and in production; Mailpit captures every message for inspection.

## Commands

From the repository root:

```bash
docker compose up -d                 # MongoDB, S3, SQS and mail
cd BE-backend
pnpm run infra:init                  # bucket (with CORS) and queues (with DLQs); idempotent
pnpm run infra:check                 # every service reachable?
pnpm run start:dev                   # the API, against all of the above
```

Stop with `docker compose down` (data stays in the named volumes). `docker compose down -v`
wipes MongoDB and S3 data. ElasticMQ keeps queues in memory, so run `pnpm run infra:init`
again after it restarts.

Resources created by `infra:init` (names come from `.env`):

| Resource | Local name | Notes |
| --- | --- | --- |
| Bucket | `sia-documents-dev` | Private; CORS for `CORS_ORIGINS` (GET, PUT, HEAD) |
| Queue | `sia-notifications` + `sia-notifications-dlq` | 5 receives, then to the DLQ; 60 s visibility |
| Queue | `sia-jobs` + `sia-jobs-dlq` | Same |

The e2e tests and CI use `sia-documents-test`, `sia-notifications-test` and `sia-jobs-test`
(set in `BE-backend/vitest.config.e2e.ts`), so tests never touch development data. CI runs the
same images as service containers and calls `pnpm run infra:init` before the e2e tests.

## Web consoles

- S3 (RustFS console): http://127.0.0.1:9001 (user `sialocal`, password `sialocalsecret`)
- SQS (ElasticMQ stats): http://127.0.0.1:9325
- Email (Mailpit inbox): http://127.0.0.1:8025

## Differences from AWS to keep in mind

| Area | Emulator behaviour | In AWS |
| --- | --- | --- |
| Credentials | Fixed key pair (`sialocal` / `sialocalsecret`), full access | IAM role per service, least privilege; no keys in the app |
| S3 encryption | No SSE-KMS | Bucket default encryption with KMS (Terraform) |
| S3 addressing | Path-style (`S3_FORCE_PATH_STYLE=true`) | Virtual-hosted style (leave the variable unset or `false`) |
| SQS durability | In memory: queues and messages vanish when the container restarts | Durable; retention up to 14 days |
| SQS limits | `sqs-limits = strict` matches AWS message limits; no throttling | API throttling and quotas apply |
| SES | Accepts any sender and recipient | Sandbox until production access is granted; verified domain identity required |
| Presigned URLs | Signed for `http://127.0.0.1:9000` | Signed for `https://<bucket>.s3.eu-west-1.amazonaws.com` |

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `pnpm run infra:check` shows FAIL | `docker compose ps`; restart with `docker compose up -d <service>`; logs with `docker compose logs <service>` |
| `The specified location constraint does not match this server's region` | RustFS region differs from `AWS_REGION`; both must be `eu-west-1` (`docker compose up -d s3` after changing it) |
| `AWS.SimpleQueueService.NonExistentQueue` | ElasticMQ restarted and lost its queues: `pnpm run infra:init` |
| `NoSuchBucket` | `pnpm run infra:init` |
| Presigned upload blocked in the browser (CORS) | Add the frontend origin to `CORS_ORIGINS`, then `pnpm run infra:init` |
| Port already in use | Another local service holds 9000, 9324, 1025 or 8025: stop it or change the left side of the port mapping and the matching `.env` value |
| Start from scratch | `docker compose down -v && docker compose up -d && pnpm run infra:init` |
