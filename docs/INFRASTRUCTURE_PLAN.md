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
| EC2 (WuzAPI) | WhatsApp MVP gateway (Phase 7 replaces it with Meta's Cloud API) | **WuzAPI** (`asternic/wuzapi:1.1.2`) + Postgres 16, compose profile `whatsapp` (not started by default) | 8088 (API + dashboard) |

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

## WhatsApp (WuzAPI)

WuzAPI is a self-hosted WhatsApp Web gateway (unofficial: use a dedicated SIM, never a personal
number; plan §11). It runs only with its profile and never sends anything by itself. The backend
works without it: with `WUZAPI_URL` / `WUZAPI_USER_TOKEN` unset, the WhatsApp channel is
disabled and WhatsApp notifications are `skipped`.

```bash
docker compose --profile whatsapp up -d          # wuzapi (127.0.0.1:8088) + wuzapi-db (volume wuzapi-db-data)
docker compose --profile whatsapp stop wuzapi wuzapi-db
```

Its settings come from the repository-root `.env` (compose reads it), with local-only defaults:
`WUZAPI_ADMIN_TOKEN`, `WUZAPI_GLOBAL_ENCRYPTION_KEY` (exactly 32 characters), `WUZAPI_GLOBAL_HMAC_KEY`
(≥ 32), `WUZAPI_GLOBAL_WEBHOOK` (default `http://host.docker.internal:3000/api/v1/webhooks/whatsapp`,
the API on the host), `WUZAPI_DB_PASSWORD`, `WUZAPI_PORT`. Generate real values with
`openssl rand -hex 16` (encryption key: 32 hex characters) and `openssl rand -hex 32`.

**Pairing a number (a person with the SIA phone does this):**

1. Start the profile and the API (`pnpm run start:dev`, port 3000) and the worker
   (`pnpm run start:worker:dev`: it processes incoming messages and checks the session).
2. Create SIA's WuzAPI user, with base64 media delivery (so files reach the webhook):
   ```bash
   USER_TOKEN=$(openssl rand -hex 32)
   curl -s -X POST http://127.0.0.1:8088/admin/users -H "Authorization: $WUZAPI_ADMIN_TOKEN" \
     -H 'Content-Type: application/json' \
     -d "{\"name\":\"sia\",\"token\":\"$USER_TOKEN\",\"events\":\"Message,ReadReceipt\",\"s3Config\":{\"enabled\":false,\"media_delivery\":\"base64\"}}"
   ```
   No per-user `webhook`: events go to the global webhook, signed with `WUZAPI_GLOBAL_HMAC_KEY`.
   (A per-user webhook is signed only by a per-user key set with `POST /session/hmac/config`;
   don't configure both, or every event arrives twice.)
3. In `BE-backend/.env`: `WUZAPI_URL=http://127.0.0.1:8088`, `WUZAPI_USER_TOKEN=$USER_TOKEN`,
   `WUZAPI_WEBHOOK_HMAC_KEY=<WUZAPI_GLOBAL_HMAC_KEY>`; restart the API and the worker.
4. Connect and scan: `curl -s -X POST http://127.0.0.1:8088/session/connect -H "Token: $USER_TOKEN"
   -H 'Content-Type: application/json' -d '{"Subscribe":["Message","ReadReceipt"],"Immediate":true}'`,
   then `curl -s http://127.0.0.1:8088/session/qr -H "Token: $USER_TOKEN"` returns `data.QRCode`, a
   `data:image/png;base64,…` URL: paste it in a browser and scan it from the phone (WhatsApp →
   Linked devices → Link a device). The dashboard at http://127.0.0.1:8088 shows the QR too.
5. `curl -s http://127.0.0.1:8088/session/status -H "Token: $USER_TOKEN"` shows `"loggedIn":true`.
   Keep the phone charged and online now and then, or WhatsApp unlinks the device; the worker
   logs `WhatsApp session lost` and emits `whatsapp.session_lost` when that happens.
6. From another phone, write to the SIA number: the onboarding text comes back. In the web app
   (or `POST /api/v1/me/whatsapp/link-code` as a student) get a code and send `LINK <code>`.

**Capturing real payloads (plan §5.1):** the test fixtures in `BE-backend/test/fixtures/wuzapi.ts`
are built from WuzAPI's source, not captured. After pairing, capture one text message, one image,
one document and one read receipt from a test phone: run a throwaway listener that appends
each body to a file (outside the repository),
`node -e "require('http').createServer((q,s)=>{let b='';q.on('data',c=>b+=c);q.on('end',()=>{require('fs').appendFileSync('/tmp/wuzapi-capture.jsonl',b+'\\n');s.end('ok')})}).listen(8090,'0.0.0.0')"`,
set `WUZAPI_GLOBAL_WEBHOOK=http://host.docker.internal:8090/` in the root `.env`, apply it with
`docker compose --profile whatsapp up -d wuzapi`, send the messages, then put the webhook back.
Replace the phone numbers, names and texts with fake ones, then update the
fixtures and the zod schemas in `src/whatsapp/wuzapi/wuzapi-webhook.ts` if field names differ.

**In AWS (Phase 5):** one EC2 instance runs the same two containers (one instance only: a number
can't be shared by two WuzAPI processes), with `WUZAPI_WEBHOOK_VERIFY_TLS=true`, the webhook
pointing at the API's public URL, and the tokens and keys from Secrets Manager. Back up the
`wuzapi-db-data` volume (EBS snapshots): losing it means pairing again.

## Web consoles

- S3 (RustFS console): http://127.0.0.1:9001 (user `sialocal`, password `sialocalsecret`)
- SQS (ElasticMQ stats): http://127.0.0.1:9325
- Email (Mailpit inbox): http://127.0.0.1:8025
- WhatsApp gateway (WuzAPI dashboard, profile `whatsapp` only): http://127.0.0.1:8088 (admin token `WUZAPI_ADMIN_TOKEN`)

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
