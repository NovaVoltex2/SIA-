# Development checkpoint: 2026-12-28

## Where things stand

The backend for Phases 2–4, the Phase 3 AI, and the Phase 5 infrastructure code are written and
tested. PRs #1–#15 are merged, but most of that code hasn't reached `BE-develop` yet: see
[`PR_MERGE_ORDER.md`](../PR_MERGE_ORDER.md) for the catch-up. Staff two-step login and
history-aware document search are built on top of it.

The top of the work, `feature/staff-totp`, contains everything. It passed 350 unit and 194 e2e tests
locally on 2026-12-28. To resume development, check it out (or `BE-develop` once merged), then:

```bash
docker compose up -d
cd BE-backend && pnpm install && pnpm run infra:init
pnpm run typecheck && pnpm test && pnpm run test:e2e
```

## Still to build (no human needed)

- Web app screens for two-step login: setup (QR code) and the code step at sign-in. Production
  staff can't work without them, because `MFA_REQUIRED` is on there by default.
- Malware scanning of uploads (needs a scanner choice).
- S3 lifecycle rule on `requests/` in Terraform, as a backstop to the upload cleanup job (#12).
- Data-retention automation (needs the retention periods from a person, item below).

## Needs a person

Each item lists what it is, why it matters, the steps, what to provide, what it unlocks, and what can carry on meanwhile.

### 1. Merge the catch-up and the two feature branches
- **Why:** agents never merge, and `BE-develop` is missing most of the backend.
- **Steps:** follow `PR_MERGE_ORDER.md`. Use merge commits.
- **Unlocks:** a single `BE-develop` with every module.
- **Meanwhile:** development can continue on top of `feature/staff-totp`.

### 2. Gemini API key
- **Why:** real chat answers, classification and embeddings. Today the fake models run.
- **Steps:**
  1. Create a key in Google AI Studio. For production, consider Vertex AI for its data-processing terms.
  2. Set `LLM_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_CHAT_MODEL`, `GEMINI_EMBEDDING_MODEL` and `EMBEDDING_DIMENSIONS` (it must match the embedding model) in `BE-backend/.env`.
  3. Re-ingest the documents.
- **Provide:** the key, kept in `.env` and Secrets Manager only.
- **Unlocks:** a live check of prompts and structured output, and tuning `RAG_MIN_SCORE`.
- **Meanwhile:** everything else works with the fake provider.

### 3. Real knowledge documents and an evaluation set
- **Why:** grounded answers need verified institutional documents, and quality needs about 50 real Q&A pairs (proposal §10.3).
- **Steps:**
  1. Upload the documents through `/admin/knowledge`.
  2. Write `test/fixtures/eval/<name>.json` in the format of the existing synthetic set.
  3. Run `pnpm run eval:rag`.
- **Unlocks:** answer-quality metrics.

### 4. Crisis contacts and template wording
- **Why:** safety. The emergency numbers are generic placeholders.
- **Steps:** add verified campus and national contacts in `src/agent/safety.ts` and `src/whatsapp/whatsapp.texts.ts`. Have the notification and onboarding wording (en/fr) reviewed.

### 5. AWS account
- **Why:** to deploy.
- **Steps:** see `infra/README.md`.
  1. Apply `infra/bootstrap` with admin credentials.
  2. Set the state bucket in `envs/<env>/backend.tf` and copy `terraform.tfvars.example`.
  3. Create ECR, push the first image tagged `bootstrap`, give every `sia/<env>/*` secret a value, then run `terraform apply`.
  4. Set the GitHub repository variables `AWS_ROLE_ARN`, `AWS_REGION`, `ECR_REPOSITORY`, `APP_RUNNER_API_ARN` and `APP_RUNNER_WORKER_ARN`.
- **Provide:** an AWS account in `eu-west-1` (check App Runner is available there), and a decision on `static_egress` (a NAT gateway costs about USD 35 a month).
- **Unlocks:** automatic deploys on merges to `main`.
- **Meanwhile:** local emulation covers S3, SQS and email.

### 6. MongoDB Atlas
- **Steps:**
  1. Create a cluster (M10 or larger for production backups) and a least-privilege database user. On `audit_logs` that user should have insert and find only.
  2. Allow the App Runner egress IP.
  3. Store `MONGODB_URI` in Secrets Manager.
  4. Confirm the vector index on `knowledge_chunks` after the first boot.

### 7. Email (SES)
- **Steps:**
  1. Verify the domain: add the DKIM CNAMEs from the Terraform output `ses_dkim_tokens`, plus SPF and DMARC records.
  2. Request production access to leave the sandbox.
  3. Create SMTP credentials in the SES console.
  4. Store `smtps://USER:PASS@email-smtp.eu-west-1.amazonaws.com:465` in `sia/<env>/SMTP_URL`, and set `MAIL_FROM` and `WEB_APP_URL`.
- **Meanwhile:** Mailpit catches every email locally.

### 8. Africa's Talking (SMS)
- **Steps:**
  1. Get sandbox credentials (`AFRICASTALKING_USERNAME=sandbox`, `AFRICASTALKING_API_KEY`).
  2. Verify the adapter's request format against the sandbox. It was written from the documentation and never called.
  3. For production: a live app, a registered sender ID for Cameroon, and credit.
- **Meanwhile:** SMS rows are marked `skipped`.

### 9. WhatsApp number (WuzAPI)
- **Steps:** follow `docs/INFRASTRUCTURE_PLAN.md` → "WhatsApp (WuzAPI)".
  1. `docker compose --profile whatsapp up -d` with real `WUZAPI_*` keys.
  2. Create the WuzAPI user.
  3. Set `WUZAPI_URL`, `WUZAPI_USER_TOKEN` and `WUZAPI_WEBHOOK_HMAC_KEY`.
  4. Connect, then scan the QR from the phone.
  5. Capture real payloads and update `test/fixtures/wuzapi.ts`.
- **Provide:** a dedicated phone number.
- **Production:** the EC2 host for WuzAPI is not in Terraform yet.

### 10. Data-protection decisions
- How long to keep audit logs (`AUDIT_RETENTION_DAYS`, currently forever), conversations (agent checkpoints expire after 90 days) and attachments.
- Whether admins may see attachments.
- Who reads the audit log (currently super_admin only).
- Whether rights officers see insights.

### 11. Repository settings
Branch protection on `main` and `BE-develop` (required checks: Backend CI, Infrastructure CI), Dependabot, secret scanning with push protection, and SonarCloud (`SONAR_TOKEN`).

### 12. NestJS Observe
Run `npx @nestjs/observe link` in `BE-backend/` to send production telemetry. The app isn't linked yet.
