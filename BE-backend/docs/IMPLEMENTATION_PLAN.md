# SIA Backend: Implementation and Setup Plan

Source: *SIA Project Proposal* (updated version, which replaces the first draft) for Advanced Software Development & Cloud Architecture.
Repo: [`NovaVoltex2/SIA-`](https://github.com/NovaVoltex2/SIA-) (monorepo). Backend in `BE-backend/`: NestJS 12 (runs on Express), TypeScript, ESM, Vitest, pnpm. Frontend in `FE-Frontend/`: React.

## 0. Repository layout

```
SIA/                              # git root = github.com/NovaVoltex2/SIA-
├─ .github/
│  ├─ workflows/
│  │  ├─ backend-ci.yml           # on: paths BE-backend/**  (lint, typecheck, tests, Sonar, Trivy, Docker build)
│  │  ├─ backend-deploy.yml       # on push to main, paths BE-backend/** → ECR → App Runner
│  │  ├─ frontend-ci.yml          # on: paths FE-Frontend/** (lint, typecheck, tests, build)
│  │  ├─ frontend-deploy.yml      # build → S3 + CloudFront (or Cloudflare Pages)
│  │  └─ infra.yml                # on: paths infra/**  (terraform fmt/validate/plan; apply on main)
│  ├─ dependabot.yml              # one entry per folder: /BE-backend, /FE-Frontend, /infra, github-actions
│  ├─ CODEOWNERS
│  └─ pull_request_template.md
├─ BE-backend/                    # this NestJS app (today's sia-be folder, moved as-is)
│  ├─ src/  test/  docs/IMPLEMENTATION_PLAN.md
│  ├─ Dockerfile  .dockerignore  .env.example
│  ├─ package.json  pnpm-lock.yaml  tsconfig*.json  vitest.config*.ts
│  └─ AGENTS.md  CLAUDE.md  .claude/  .agents/
├─ FE-Frontend/                   # React app (Vite + TypeScript)
│  ├─ src/  public/
│  ├─ src/api/generated/          # client generated from the backend's OpenAPI (/docs-json)
│  └─ package.json  .env.example
├─ infra/                         # Terraform: AWS (App Runner, ECR, S3, SQS, SES, Secrets, IAM, CloudWatch), WuzAPI EC2
│  ├─ bootstrap/                  # state bucket, GitHub OIDC role (applied once by hand)
│  └─ envs/{dev,prod}/
├─ docker-compose.yml             # local dev: Mongo Atlas Local, LocalStack, WuzAPI + Postgres
├─ docs/                          # proposal PDF, architecture diagrams, ADRs, API notes
├─ .gitignore  .editorconfig
└─ README.md                      # what SIA is, how to run BE + FE locally
```

Why this shape:
- **Two independent apps, one repo.** `BE-backend` and `FE-Frontend` each keep their own `package.json` and lockfile, so each builds and deploys on its own. No workspace tooling is needed at the start. If shared code appears later (e.g. shared types), add a `pnpm-workspace.yaml` at the root then.
- **GitHub Actions workflows must live in the root `.github/workflows/`.** Each workflow uses `paths:` filters and `defaults.run.working-directory`, so a frontend-only change doesn't run the backend pipeline, and vice versa.
- **The API contract is the OpenAPI document**, not shared code: the frontend generates its client from the backend's Swagger JSON (e.g. with `openapi-typescript` or `orval`), so backend changes show up as frontend type errors.
- **`infra/` and `docker-compose.yml` sit at the root** because they serve both apps.
- **The repo is public.** `.env` files stay ignored (root `.gitignore` plus each app's), GitHub secret scanning and push protection are on, and real secrets live only in GitHub Actions secrets and AWS Secrets Manager.

> **About the stack.** The proposal names "Node.js + Express". NestJS runs on Express (`@nestjs/platform-express`), so the stated stack is still accurate, and Nest adds the module structure the proposal asks for (§5, "modular architecture").

---

## 1. What the backend must deliver

Mapped from proposal §3.2, §4, §5.1 and §8.1.

| Proposal module | Backend responsibility | Functional reqs |
| --- | --- | --- |
| **SIA Connect** | Web REST API + WhatsApp through a self-hosted **WuzAPI** gateway (REST + webhooks); student identity across both channels; request tracking | FR 9, 12, 17 |
| **SIA Intelligence** | Gemini LLM via API, RAG over verified documents, LangGraph agent (classify → retrieve → suggest providers → ask consent → draft case summary → schedule follow-up), human approval for sensitive actions | FR 10, 11 |
| **SIA Network** | Directory of departments, human-rights resource persons, counselling services and external organisations (verified, categorised, located) | FR 13 |
| **SIA Response** | Assistance requests (cases), consent-based referrals (accept / request info / redirect), case notes, interventions, follow-ups, student–provider messaging | FR 12, 14, 15 |
| **Notifications** | In-platform, email (SES), SMS (Africa's Talking), optional WhatsApp; urgency-based priority; no sensitive content in email/SMS previews | FR 16 |
| **SIA Insights** | Admin reports: request volumes, categories, response times, referral outcomes, provider load | FR 18 |
| **Cross-cutting** | Auth + RBAC, audit logs, consent records, data minimisation, retention, encryption, input validation, rate limiting | §7.3, §8.2 |

**Roles:** `student`, `admin` (institution administrator), `provider` (a support-provider staff member: department officer, counsellor, external organisation), `rights_officer` (human-rights resource person; a provider with extra case visibility), `super_admin`.

---

## 2. Target architecture (modular monolith)

```
                ┌──────────── Cloudflare (DNS, WAF, TLS) ────────────┐
 WhatsApp ◀─▶ WuzAPI (EC2, private) ──webhook (HMAC)──┐              │
              ▲  REST /chat/send/* (Token)          │              │
 React web / provider portal ──HTTPS────────────────┼──▶ AWS App Runner: sia-be (NestJS)
                                                    │      ├─ api (REST, Swagger)
                                                    │      ├─ whatsapp webhook
                                                    │      └─ SQS worker (same image, WORKER=1)
                                                    │
   MongoDB Atlas (data + Atlas Vector Search + LangGraph checkpoints)
   S3 (documents)   SQS (+DLQ) (notifications, follow-ups, ingestion)
   SES (email)   Africa's Talking (SMS)   Gemini API (chat + embeddings)
   Secrets Manager   CloudWatch (+ NestJS Observe)   ECR   IAM
```

- **One codebase, two run modes.** The API service handles HTTP. A worker (same Docker image, started with a flag) consumes SQS. Both can run as App Runner services, or the worker can run on ECS Fargate (App Runner only serves HTTP, so the worker needs a health endpoint).
- **Async work goes through SQS:** sending notifications, follow-up reminders (SQS delay up to 15 min, or a scheduler job for longer delays), document ingestion and embeddings, and replying to WhatsApp messages (the webhook must answer WuzAPI quickly, then process in the background).

### Source layout

```
src/
  main.ts                 # API bootstrap (rawBody: true for webhooks, helmet, CORS, validation)
  worker.ts               # SQS consumer bootstrap
  app.module.ts
  config/                 # @nestjs/config + zod env schema
  common/                 # guards, filters, interceptors, pagination, audit decorator, PII redaction
  database/               # Mongoose connection, base schema plugins (timestamps, soft delete)
  auth/                   # sign-in, tokens, OTP, MongoDB auth store
  users/                  # users, student profiles, staff accounts, roles
  connect/
    web/                  # student chat endpoints (SSE streaming)
    whatsapp/
      whatsapp.channel.ts # provider-neutral interface: sendText, sendDocument, markRead, typing, parseInbound, verify
      wuzapi/             # MVP adapter: WuzAPI REST client + HMAC webhook scheme + payload schema
      cloud-api/          # post-MVP adapter: Meta WhatsApp Business Cloud API (Phase 7)
    conversations/        # conversations + messages (channel-agnostic)
  intelligence/
    llm/                  # Gemini client (chat + embeddings)
    knowledge/            # documents, chunking, embedding, vector search
    agent/                # LangGraph graph, tools, checkpointer, approval interrupts
    safety/               # crisis keyword routing, redaction, prompt guardrails
  network/                # providers, services, categories, locations, verification
  response/
    requests/             # assistance requests (cases) + status machine
    referrals/            # referral lifecycle
    consents/
    case-notes/
    follow-ups/
  notifications/          # dispatcher, channels (in-app, email, sms, whatsapp), preferences
  files/                  # S3 presigned upload/download, attachment metadata
  insights/               # aggregation pipelines, report endpoints, CSV export
  audit/                  # audit log writer + query API
  queue/                  # SQS producer/consumer abstraction
  health/                 # @nestjs/terminus
```

---

## 3. Technology decisions (proposal → concrete package)

Nest first-party packages were checked against docs.nestjs.com (Dec 2026). Items marked ⚠ have a gap that needs a decision or custom code.

| Need | Proposal | Implementation |
| --- | --- | --- |
| HTTP | Node/Express | NestJS 12 + `@nestjs/platform-express` (already in place) |
| DB | MongoDB Atlas | `@nestjs/mongoose` + `mongoose` (`MongooseModule.forRootAsync`, `@Schema/@Prop`) |
| Vector search | RAG + vector search | **Atlas Vector Search** (`$vectorSearch` aggregation stage) on a `knowledge_chunks` collection. `@nestjs/ai` stops at producing vectors, so storage and search are ours, and Atlas keeps everything in one database |
| LLM | Gemini API by default, any provider by configuration ([AI_PROVIDERS.md](AI_PROVIDERS.md)) | `@langchain/google-genai` (chat + embeddings) inside LangGraph. Alternative: `@nestjs/ai` + `@ai-sdk/google` (see decision D1) |
| Agent orchestration | LangGraph | `@langchain/langgraph` (JS). `interrupt()` provides the human-approval checkpoints; `@langchain/langgraph-checkpoint-mongodb` persists graph state in Atlas |
| Config | Secrets Manager / env | `@nestjs/config` + `zod` env validation. App Runner injects Secrets Manager values as env vars |
| Validation | input validation | `zod` + `StandardSchemaValidationPipe` (`@Body({ schema })`) |
| Auth | secure auth + RBAC | `@nestjs/authentication` (JWT access + rotating refresh tokens, scrypt hashing, magic link / OTP) ⚠ no MongoDB store is documented, so write a custom store against its store interfaces (D2). Permissions: `@nestjs/authorization` policies |
| WhatsApp gateway | Cloud API → **WuzAPI** (decision changed) | Self-hosted [WuzAPI](https://github.com/asternic/wuzapi) (Go, MIT, built on `whatsmeow`, i.e. WhatsApp Web multi-device). One WuzAPI "user" = one linked SIA WhatsApp number, paired by QR code. Runs as a **single** instance with PostgreSQL for session storage (see §8 Phase 5) |
| WhatsApp inbound | WuzAPI webhook | WuzAPI posts events to `POST /api/v1/webhooks/whatsapp`. Set `WEBHOOK_FORMAT=json` so the body is raw JSON, and an HMAC key (`WUZAPI_GLOBAL_HMAC_KEY` or `POST /session/hmac/config`). Verify the `x-hmac-signature` header (HMAC-SHA256 of the raw body) with a custom `@nestjs/webhooks` signature scheme, and also check the `token` field in the payload. Subscribe only to `Message` and `ReadReceipt` |
| WhatsApp outbound | WuzAPI REST | `WuzapiClient` (thin `fetch` wrapper, user token in the `Token` header): `POST /chat/send/text` (`Phone`, `Body`, optional `ContextInfo` for replies), `/chat/send/document`, `/chat/send/image`, `/chat/markread`, `/chat/presence` (typing indicator). Reply to the full JID taken from the incoming event |
| Files | S3 | `@nestjs/storage` `S3Disk` (no AWS SDK needed). `signedUpload` for direct browser uploads, `signedUrl` for downloads, SSE-KMS |
| Email | SES | `@nestjs/mail` `SesTransport`. `LogMailTransport` / `InMemoryMailTransport` in dev and tests |
| SMS | Africa's Talking | Thin `SmsProvider` interface + Africa's Talking REST client (sandbox in dev) |
| Queue | SQS | ⚠ `@nestjs/bullmq` is Redis-only, so use `@aws-sdk/client-sqs` behind a small `QueueService` + long-polling consumer, with a DLQ for retries. LocalStack in dev |
| Outbox | reliability | ⚠ `@nestjs/outbox` has no MongoDB store. Instead write a `notifications` document with `status: pending` in the same Mongo transaction as the business change, then enqueue it; a sweeper re-enqueues stuck `pending` rows |
| Scheduled jobs | follow-ups, retention | `@nestjs/schedule` + `@nestjs/locks` (so only one instance runs each job) |
| Internal events | decoupling | `@nestjs/event-emitter` (`request.created`, `referral.accepted` → notifications, audit) |
| Rate limiting | DevSecOps | `@nestjs/throttler` (stricter limits on auth, chat and webhook routes) |
| API docs | | `@nestjs/swagger` (OpenAPI at `/docs`, consumed by the React team) |
| Health | | `@nestjs/terminus` (`/health`: mongo ping, SQS reachability) |
| Security headers | | `helmet`, CORS allow-list |
| Observability | CloudWatch | App Runner sends stdout JSON logs to CloudWatch automatically. NestJS Observe is already linked for traces and errors. Add CloudWatch alarms in Terraform |
| Realtime in-app alerts | portal alerts | Server-Sent Events (`@Sse`) per user, with an unread count in REST |

---

## 4. Data model (MongoDB collections)

All collections get `createdAt` / `updatedAt`. Sensitive free-text fields are encrypted at the field level (see §6).

| Collection | Key fields |
| --- | --- |
| `users` | `email?`, `phoneE164?`, `passwordHash?`, `roles[]`, `status`, `providerId?`, `lastLoginAt`, `mfa` |
| `student_profiles` | `userId`, `matricule?`, `institution`, `faculty?`, `whatsappWaId?`, `preferredChannel`, `language` |
| `providers` | `name`, `type` (department, rights_person, counselling, ngo, legal, health…), `categories[]`, `locations[]`, `contact`, `verified`, `verifiedBy`, `verifiedAt`, `active`, `capacity` |
| `provider_services` | `providerId`, `name`, `description`, `categories[]`, `eligibility`, `hours`, `howToAccess` |
| `categories` | `slug`, `label`, `sensitivity` (low, high, critical), `defaultUrgency` |
| `knowledge_documents` | `title`, `source`, `s3Key`, `mime`, `status` (uploaded, processing, published, archived), `verifiedBy`, `version`, `institution`, `tags[]` |
| `knowledge_chunks` | `documentId`, `text`, `embedding: number[]`, `meta` (page, heading), `published` (**Atlas Vector Search index on `embedding`**, filter fields `published`, `institution`) |
| `conversations` | `studentId`, `channel` (web, whatsapp), `status`, `lastMessageAt`, `agentThreadId` |
| `messages` | `conversationId`, `role` (student, assistant, staff, system), `content`, `channelMessageId?`, `citations[]`, `redacted` |
| `assistance_requests` | `ref` (e.g. SIA-2026-000123), `studentId`, `categoryId`, `urgency`, `status`, `summary` (AI draft, staff-approved), `description` (encrypted), `attachments[]`, `assignedProviderId?`, `conversationId?`, `isAnonymousToProvider` |
| `referrals` | `requestId`, `fromProviderId?`, `toProviderId`, `status` (pending_consent, sent, accepted, info_requested, redirected, declined, closed), `consentId`, `history[]` (status, actor, note, at) |
| `consents` | `studentId`, `requestId`, `scope` (share_summary, share_contact, share_documents), `grantedAt`, `revokedAt?`, `channel`, `textVersion` |
| `case_notes` | `requestId`, `authorId`, `type` (note, intervention, contact_attempt), `body` (encrypted), `visibility` |
| `follow_ups` | `requestId`, `dueAt`, `type`, `status`, `jobId` |
| `notifications` | `userId`, `channel`, `templateKey`, `payload` (non-sensitive only), `priority`, `status` (pending, sent, failed), `attempts`, `readAt?` |
| `notification_prefs` | `userId`, per-event channel choices, quiet hours |
| `audit_logs` | `actorId`, `actorRole`, `action`, `resourceType`, `resourceId`, `ip`, `userAgent`, `diff?`, `at` (append-only; app user has insert/find only) |
| `auth_*` | sessions, refresh tokens, OTP/magic-link codes (for the custom auth store, with TTL indexes) |
| `agent_checkpoints` | written by the LangGraph MongoDB checkpointer |

**Request status machine:** `draft → submitted → triaged → referred → in_progress → resolved → closed`, plus `withdrawn` (by the student) and `escalated_emergency`. Transitions are enforced in `RequestsService` and every transition is audited.

---

## 5. Key flows

### 5.1 WhatsApp message (student, via WuzAPI)
1. WuzAPI calls `POST /api/v1/webhooks/whatsapp`. Verify `x-hmac-signature`, **drop** events that are from SIA's own number (`IsFromMe`), group chats (`@g.us`), status broadcasts and non-`Message` types. De-duplicate by WhatsApp message id (unique index), store the message, enqueue `whatsapp.inbound`, and answer `200` immediately.
2. The worker finds or creates the student by sender JID / phone (an unknown number gets onboarding and linking to a web account by OTP), loads the conversation, and runs the LangGraph agent with `thread_id = conversation.agentThreadId`. While the agent works: `/chat/markread`, then `/chat/presence` `composing`.
3. The agent replies with `/chat/send/text`. WuzAPI documents no plain button or list messages, so consent uses **explicit text replies** ("Reply *YES* to share your request with the Counselling Unit, or *NO*"). Only an exact YES / OUI counts, and the consent record stores the message id.
4. `ReadReceipt` events update `messages`. Media from students (images, PDFs) arrives as base64 (or S3 if WuzAPI's S3 delivery is enabled) and is moved into SIA's own S3 bucket, never kept in WuzAPI.
5. A scheduled check calls `GET /session/status`. If `loggedIn` is false, alert the admins (the number must be re-paired by QR) and fall back to email/SMS for notifications.

> Field names of WuzAPI's incoming `Message` event (sender, id, text, push name, timestamp) aren't spelled out in its docs. Capture a real payload in Phase 4, save it as a test fixture, and write a zod schema for it before writing the handler.

### 5.2 LangGraph agent (SIA Intelligence)
Nodes:
1. `safety_check`: crisis or emergency keywords plus an LLM classifier. If triggered, reply immediately with emergency contacts, flag the request `escalated_emergency` and notify the on-call officer. The flow stops there.
2. `classify`: category, urgency, intent (question, request help, track status). Uses Gemini structured output.
3. `retrieve`: embed the query, run `$vectorSearch` over published chunks, and answer only from the retrieved text with citations. If nothing relevant comes back, the agent says "I don't know" and offers human contact.
4. `suggest_providers`: query `providers` by category, location and verification.
5. `request_consent`: `interrupt()` waits for the student's explicit yes, then writes a `consents` record.
6. `draft_case_summary`: summary with PII minimised. Sensitive categories pause at `interrupt()` for **staff approval** before the referral is sent.
7. `create_request_and_referral` and `schedule_follow_up`: tools that call the Nest services. The agent never writes to the database directly.

Guardrails: redact names, phone numbers, emails and matricules before calling Gemini wherever possible; system prompt forbids diagnoses, judging the validity of allegations and legal verdicts (proposal §4.2, §10); store prompt and model version per message; give each request a token budget and timeout.

### 5.3 Referral lifecycle (SIA Response)
Student consents → referral `sent` → provider notified (portal + email/SMS with **no case details**, just "You have a new referral. Sign in to view") → provider can **accept**, **request info** (student is notified and replies), or **redirect** (choose another provider; new consent needed if the scope changes) → case notes and interventions → resolved → follow-up check-in with the student → closed.

### 5.4 Notifications
Domain event → `NotificationsService.dispatch(userId, templateKey, data, priority)` → read preferences → one `notifications` row per channel → SQS → channel sender with retries and backoff → DLQ after N attempts → CloudWatch alarm on DLQ depth. Critical urgency skips quiet hours.

---

## 6. Security and privacy (DevSecOps, proposal §7.3)

- **AuthN:** students sign in with email + password or a magic link. WhatsApp users are identified by their WhatsApp JID (phone number) and linked to an account through an OTP. Staff use password + TOTP (required for `admin` and `rights_officer`). Access tokens last 15 min; refresh tokens rotate and are revoked as a family on reuse.
- **AuthZ:** `@nestjs/authorization` policies. A provider sees only requests referred to their provider. A student sees only their own. Admins see aggregates and the directory but **not case notes** unless explicitly granted. Every access to a case is audited.
- **Encryption:** TLS everywhere (Cloudflare → App Runner, Atlas TLS). Atlas encryption at rest. Mongo **Client-Side Field Level Encryption** (or app-level AES-256-GCM with a KMS data key) for `description`, `case_notes.body` and attachments' metadata. S3 SSE-KMS, bucket private, Block Public Access on.
- **Data minimisation and retention:** TTL indexes on auth codes and raw webhook payloads. Closed cases are anonymised after a configurable N months. The student can export or delete their data (Cameroon Law No. 2024/017 on personal data protection).
- **App hardening:** helmet, strict CORS, zod validation on every input, throttling, body size limits, file-type and size checks on presigned uploads, NoSQL-injection-safe queries (no raw `$where`, strip `$` keys).
- **Secrets:** nothing in git. `.env` locally; AWS Secrets Manager in production; GitHub → AWS through OIDC (no long-lived AWS keys in GitHub).
- **Pipeline:** SonarQube/SonarCloud, Trivy (image + `pnpm-lock.yaml`), GitHub secret scanning + push protection, Dependabot, `pnpm audit`.
- **Human oversight:** AI output that affects a referral needs staff approval for sensitive categories; all AI actions are logged with the model and prompt version.

---

## 7. API outline (v1, prefix `/api/v1`)

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register`, `/auth/sign-in`, `/auth/refresh`, `/auth/sign-out`, `/auth/magic-link`, `/auth/otp/verify`, `POST /auth/password/{forgot,reset,change}`, `GET /auth/me`, `GET /auth/mfa`, `POST /auth/mfa/{enroll,confirm,replace,recovery-codes,disable}` |
| Chat (web) | `POST /conversations`, `GET /conversations/:id/messages`, `POST /conversations/:id/messages` (SSE stream reply), `POST /conversations/:id/consent` |
| WhatsApp | `POST /webhooks/whatsapp` (WuzAPI events); admin: `GET /admin/whatsapp/status`, `POST /admin/whatsapp/connect` and `GET /admin/whatsapp/qr` (proxy WuzAPI's QR so an admin can re-pair from the portal), `POST /admin/whatsapp/logout` |
| Requests (student) | `POST /requests`, `GET /requests`, `GET /requests/:ref`, `POST /requests/:ref/withdraw`, `POST /requests/:ref/messages`, `POST /requests/:ref/attachments/upload-url` |
| Provider portal | `GET /portal/referrals?status=`, `GET /portal/referrals/:id`, `POST /portal/referrals/:id/accept / request-info / redirect / decline`, `POST /portal/requests/:id/notes`, `PATCH /portal/requests/:id/status` |
| Directory | `GET /providers` (public, verified only), `GET /providers/:id`; admin: `POST/PATCH/DELETE /admin/providers`, `POST /admin/providers/:id/verify`, staff invites |
| Knowledge | admin: `POST /admin/knowledge/upload-url`, `POST /admin/knowledge/:id/publish`, `GET /admin/knowledge`, `DELETE /admin/knowledge/:id` |
| Notifications | `GET /notifications`, `POST /notifications/:id/read`, `GET /notifications/stream` (SSE), `GET/PUT /notifications/preferences` |
| Insights | `GET /admin/insights/overview`, `/requests-by-category`, `/response-times`, `/referral-outcomes`, `/providers/load`, `GET /admin/insights/export.csv` |
| Audit | `GET /admin/audit-logs` |
| Ops | `GET /health`, `GET /docs` |

---

## 8. Implementation phases

Follows proposal §9. Each phase ends with something that can be tested and demonstrated.

### Phase 0: Repo and foundation (≈ 3–4 days)
- Restructure into the monorepo layout in §0 (move this app into `BE-backend/`, create `FE-Frontend/`, root README, `.gitignore`, `.github/`), first commit on `main`, push to `NovaVoltex2/SIA-`; branch protection on `main`; PR template; CODEOWNERS.
- `@nestjs/config` + zod env schema (app refuses to start with bad config); `.env.example`.
- Global: `/api/v1` prefix, helmet, CORS, zod validation pipe, error filter with a consistent error body, JSON logger with redaction, Swagger, throttler, terminus `/health`.
- Mongo connection (`@nestjs/mongoose`), local `docker-compose.yml` (Atlas Local + LocalStack).
- Basic CI: lint, typecheck, unit + e2e tests (Mongo service container), Docker build.

```bash
pnpm add @nestjs/config zod @nestjs/mongoose mongoose @nestjs/swagger @nestjs/throttler @nestjs/terminus helmet @nestjs/event-emitter
```

### Phase 1: Requirements and design, finalised (in parallel with Phase 0)
- Use cases, sequence diagrams for the 4 flows in §5, collection schemas and indexes, OpenAPI draft shared with the frontend.
- Seed data: categories, sample providers, sample UB documents (synthetic data only, per the first proposal draft).

### Phase 2: Core development (≈ 2–3 weeks)
1. **Auth + users + RBAC:** custom Mongo auth store, student registration, staff invites, roles, policies, TOTP for staff. Tests: sign-in timing (no account-existence leak), token rotation, role isolation.
   - **Status: done** (`src/auth`, `src/users`). Bearer JWTs (15 min) + rotating refresh tokens in MongoDB (`MongoRefreshTokenStore`, checked by the package's contract suite); reuse of a refresh token revokes the whole sign-in. Routes: `POST /api/v1/auth/{register,sign-in,refresh,sign-out}`, `GET /api/v1/auth/me`, `POST|GET|PATCH /api/v1/admin/users`. Every route is closed unless `@Public()`, and needs a `@Can()` check. `UserPolicy`: admins manage staff and students; admin roles and admin accounts only by a `super_admin`; nobody changes their own account; disabling an account signs it out everywhere. First `super_admin`: `pnpm run admin:create`.
   - Staff invites by email: **done** (`src/users`, `InvitesModule`). `user_invites` (email, roles, providerId, invitedBy, SHA-256 of the token's secret, `expiresAt` from `INVITE_TTL_HOURS` (72), status `pending | accepted | revoked | expired`, one pending invite per email). `POST|GET /api/v1/admin/invites`, `DELETE /api/v1/admin/invites/:id`, `POST /api/v1/admin/invites/:id/resend` (same `UserPolicy.grant` rules as `POST /admin/users`), public `POST /api/v1/invites/accept` (rate-limited like sign-in). The email (Mailer, English + French) links to `WEB_APP_URL/invite/accept?token=…` (WEB_APP_URL already existed for notification emails, so no `APP_PUBLIC_URL`; invites answer 503 while it's unset).
   - Password reset by email and password change: **done** (`src/auth/passwords.*`, `MongoEmailTokenStore`). The web app needs the page `/reset-password?token=…`. Magic links aren't built.
   - TOTP for staff: **done** (`src/auth/mfa.*`, `MongoMfaStore`, checked by the package's contract suite). Authenticator app plus 10 one-time recovery codes; 5 wrong codes lock it for 15 minutes; required for `rights_officer`, `admin` and `super_admin` in production (`MFA_REQUIRED`), optional for provider staff. Lost phone: an admin resets it (`DELETE /admin/users/:id/mfa`), or `pnpm run admin:reset-mfa`. The web app needs the setup screen (QR code from `uri`) and the code step at sign-in before production staff can work.
2. **SIA Network:** providers, services, categories, verification workflow, public directory search (text index + category/location filters).
   - **Status: done** (`src/network`). Categories (slug, sensitivity, default urgency), with admin routes and a public list. Providers with embedded services (fewer reads; one text index covers providers and services; this differs from the separate `provider_services` collection in §4). Verification: `pending → verified | rejected`, where verifying needs a contact method. Archiving instead of deleting. Public directory `GET /api/v1/providers?q=&category=&type=&city=&page=&limit=` (verified only, ranked by relevance), `GET /api/v1/providers/:id`, `GET /api/v1/categories`. Admin `/api/v1/admin/{categories,providers}` (including `/verify`, `/reject` and `/services`). Provider portal `/api/v1/portal/provider` for staff to keep their listing current. Staff accounts with the `provider` role must be linked to a provider. Seed: `pnpm run seed:network [-- --samples]`.
   - Later: French text analysis (Atlas Search) and geo search, once locations have coordinates.
3. **SIA Response:** requests + status machine, consents, referrals lifecycle, case notes, provider portal endpoints.
   - **Status: done** (`src/response`).
     - Requests: `SIA-YYYY-NNNNNN` references; the category's default urgency is a floor; the status machine is enforced in `CaseWorkflow` with conditional writes.
     - Referrals: `pending_consent` until the student consents; at most one active per request.
     - Consents record their scopes and text version; they can be declined or revoked.
     - Case notes (provider plus rights officers, never admins) and per-referral messages.
     - Request descriptions, notes and messages are encrypted at the application level (AES-256-GCM, `DATA_ENCRYPTION_KEY`; moving to a KMS data key or CSFLE later is possible through the `v1:` format version).
     - Routes: `/api/v1/requests` (student: create, list, view, withdraw, close, consent, decline consent, revoke, messages), `/api/v1/triage/requests` (admins and rights officers: queue, triage, refer, escalate, close, notes), `/api/v1/portal/referrals` (accept, request info, redirect, decline, messages) and `/api/v1/portal/requests/:ref/{status,notes}`. Request and referral events are emitted for notifications.
   - Later: attachments (Files step), audit entries (Audit step), the staff-approved AI summary (Phase 3), notifications on the events (Phase 4), follow-ups. Multi-step changes (for example ending a referral and moving the request) are separate conditional writes; wrap them in a MongoDB transaction if partial failures show up.
4. **Files:** `@nestjs/storage` S3Disk, presigned upload/download, attachment validation.
   - **Status: done** (`src/files`). `attachments` collection; the browser uploads straight to S3 with a presigned PUT signed for the declared type and size, then confirms, and the API checks the object (HEAD size and type, first bytes against the declared type) before it is `ready`; a mismatch deletes the object and marks it `rejected` (422). Allow-list: PDF, JPEG, PNG, WebP, HEIC, plain text, DOCX; 10 MiB per file; 10 per request. Server-generated keys `requests/<ref>/<uuid>`; file names sanitised and encrypted. Downloads are 5-minute presigned GETs. Routes: `/api/v1/requests/:ref/attachments` (student: upload-url, confirm, list, download-url, delete while open), `/api/v1/portal/requests/:ref/attachments` (provider, with `share_documents` consent) and `/api/v1/triage/requests/:ref/attachments` (admins, rights officers). Events `attachment.{uploaded,rejected,deleted,downloaded}`.
   - Pending uploads never confirmed: **done**. `PendingUploadsJob` (worker, every 10 minutes, one instance) expires attachments still `pending` after `FILES_PENDING_TTL_HOURS` (24) and deletes their objects (`attachment.expired`, audited); a late confirm gets 409. An S3 lifecycle rule on `requests/` (Terraform) would be a second safety net.
   - Later: malware scanning before `ready`.
5. **Audit module** (decorator + interceptor) wired into all sensitive endpoints.
   - **Status: done** (`src/audit`). Append-only `audit_logs` (actor, roles, action, resource, `caseRef`, outcome, ip, user agent, request id, small sanitized `meta`; no TTL, retention not decided: `AUDIT_RETENTION_DAYS`). `@Audited()` + global interceptor on every case-reading route (student, triage, portal, notes, messages) and on admin user, provider and category changes; domain, sign-in and authorization-denial events recorded by a listener. `GET /api/v1/admin/audit-logs` for `super_admin`.
6. **Insights v1:** aggregation pipelines for the dashboard.
   - **Status: done** (`src/insights`, pipelines in `src/response/response-stats.repository.ts`). `GET /api/v1/admin/insights/{overview,requests-by-category,response-times,referral-outcomes,providers/load,export.csv}` with `from`, `to` (default 30 days, max 366), `categorySlug`, `providerId`; admins and rights officers; cells under 3 hidden from all but super admins. Later: complementary suppression (a hidden cell can be worked out from a total), caching, more datasets.

```bash
pnpm add @nestjs/storage   # @nestjs/authentication and @nestjs/authorization: installed
```

### Phase 3: AI integration (≈ 2–3 weeks)
1. Gemini client (chat + embeddings); model names in config.
   - **Status: done, untested against Gemini** (`src/llm`). `LlmService` is the only way to the models: `LLM_PROVIDER=gemini|fake` (fake, deterministic and offline, by default outside production; production refuses to start without `gemini` and `GEMINI_API_KEY`). Every call: PII redaction of the student's text, input trimmed to `LLM_MAX_INPUT_TOKENS`, output capped, `LLM_TIMEOUT_MS`, a per-turn `LLM_TURN_TOKEN_BUDGET`, and a record (task, provider, model, tokens, latency) stored with the assistant message with its prompt version. No API key exists yet: the Gemini adapter (`@langchain/google-genai`) has never made a real call.
   - **Provider-agnostic layer: done, hosted providers tested against stub servers only** (`src/ai`, [AI_PROVIDERS.md](AI_PROVIDERS.md)). Provider and model per capability, from the environment or `/admin/ai`, with compatibility checks, fallbacks, usage and cost, and a safe way to change the embedding model.
2. Knowledge ingestion: upload → SQS → extract text (PDF/DOCX) → chunk (~800 tokens, overlap) → embed → `knowledge_chunks`; Atlas Vector Search index; publish/unpublish.
   - **Status: done** (`src/knowledge`). `/api/v1/admin/knowledge` (admins): presigned upload to the documents bucket (PDF, DOCX, Markdown, text; 20 MiB), confirm (content sniffed), new versions, publish/unpublish, re-ingest, delete (file + chunks), search preview and answer preview. Ingestion is a `knowledge.ingest` job on the `jobs` queue (worker): extract (pdf-parse, mammoth; no OCR), chunk (800 tokens, 100 overlap, headings start sections), embed, write a new run of chunks, then drop the old run. The `knowledge_chunks_embedding` vector index (with `published`, `institution`, `language` filters) is created or updated at startup; on Atlas in the cloud, check it exists after the first deploy.
3. Retrieval service + grounded answer with citations; evaluation set of ~50 Q&A pairs to measure answer relevance (proposal §10.3 evaluation).
   - **Status: done, evaluation data to write** (`RetrievalService`, `src/knowledge/evaluation`). Published chunks of the student's institution (and `all`) above `RAG_MIN_SCORE` (default 0.7 with Gemini, 0.6 with the fake embeddings); answers cite `[n]`, otherwise an explicit "I don't know" with how to reach a person. `pnpm run eval:rag` reports hit rate, citation accuracy and precision, abstention and answer coverage for `test/fixtures/eval/*.json` (10 synthetic pairs now). The real set of about 50 pairs over the institution's verified documents is still to be written by the team; then tune `RAG_MIN_SCORE` with Gemini.
4. LangGraph agent with the nodes in §5.2, MongoDB checkpointer, `interrupt()` for consent and staff approval, tools calling Nest services.
   - **Status: done** (`src/agent`, `src/conversations`). Nodes: safety check (keyword rules in English and French, then the model) → crisis guidance + an escalated request (`escalated_emergency`, once per conversation) and no further automation; classify (category from the active categories, urgency with the category's default as a floor, intent); answer; track status; suggest providers (verified, accepting, matching category); consent `interrupt()`; on consent, summary drafted by the model, request filed and referral proposed through the response module (`RequestsRepository`, `CaseWorkflow`); low-sensitivity categories are shared at once, high/critical wait for a staff approval `interrupt()` (`GET /api/v1/triage/assistant-approvals`, `POST /api/v1/triage/requests/:ref/assistant-approval`, rights officers and admins, summary editable). Checkpoints in `agent_checkpoints` / `agent_checkpoint_writes` (90-day TTL) hold redacted text and ids only.
5. Web chat endpoint with SSE streaming; safety/crisis routing; PII redaction.
   - **Status: done** (`ChatController`). `POST|GET /api/v1/conversations`, `GET /api/v1/conversations/:id/messages`, `POST /api/v1/conversations/:id/messages` (reply as SSE: `meta`, `token`, `done` | `error`), `POST /api/v1/conversations/:id/consent`. Students only, owner only (404), audited. Messages encrypted in `conversation_messages`. WhatsApp: linked students' messages go to the same agent in one `whatsapp` conversation per student; consent by replying YES / OUI [number] or NO / NON (summary only, no contact details).
   - Multi-turn context: **done** (`src/agent/history.ts`, `classification.ts`, `RetrievalService.standaloneQuestion`). When a turn starts, the last `AGENT_CLASSIFIER_HISTORY_TURNS` (default 6) student texts and assistant replies of the conversation are read from `conversation_messages`, redacted like the turn's own text, merged so turns alternate, cut to 300 tokens each and capped at min(¼ `LLM_MAX_INPUT_TOKENS`, ⅒ `LLM_TURN_TOKEN_BUDGET`) tokens, then passed as `history` to the safety, classify and summary calls (`PROMPT_VERSION` `agent-2026-12-v3`), so a request reached through a follow-up is summarised from the whole exchange. The request's `description` stays the student's latest message. For answers, a follow-up is first rewritten into a self-contained question from the same history (one extra model call, only when there is history), which is then searched and answered; earlier messages stay out of the answer prompt. The keyword crisis rules still look at the latest message only.
   - Still to do: a Gemini key and a live check of prompts and structured outputs; the evaluation set; the institution's verified campus crisis contacts (`src/agent/safety.ts`); OCR for scanned PDFs. Documents stalled for 10 minutes are rescheduled by the worker (`StalledIngestionJob`, every 5 minutes, 3 tries, then `failed`).

```bash
pnpm add @langchain/langgraph @langchain/core @langchain/google-genai @langchain/langgraph-checkpoint-mongodb pdf-parse mammoth
```

### Phase 4: Communication integration (≈ 1.5–2 weeks)
1. `QueueService` (SQS producer + long-poll consumer, DLQ, idempotency by message id) and `worker.ts`.
   - **Status: done** (`src/queue`, `src/worker.ts`, `src/common/locks`). JSON envelopes, handlers by message type, concurrency limit, delete on success, growing retry delay on failure and DLQ after 5 receives, visibility extended while a handler runs, graceful shutdown, handled ids skipped for 7 days (`processed_messages`). The API only sends (`QUEUE_CONSUMERS_ENABLED=false`); the worker (`pnpm run start:worker`) consumes and runs scheduled jobs, with `GET /health` on `PORT` for App Runner. `@nestjs/locks` on MongoDB (`MongoLockStore`, checked by the package's contract suite).
2. Notifications module: in-app + SSE, email (`@nestjs/mail` SES), SMS (Africa's Talking), preferences, priorities, templates with no sensitive content.
   - **Status: done, except live SMS** (`src/notifications`). Rows per channel (`notifications`), preferences with quiet hours and language (`notification_prefs`), en/fr templates carrying only the request ref, in-app inbox + SSE (MongoDB change stream), email over SMTP (Mailpit / SES SMTP), sweeper on one worker instance. Listeners on the Response events (consent needed, referral sent, accepted, info requested, declined, redirected, resolved, escalated, new message). Africa's Talking adapter written and unit-tested against a mocked `fetch`; untested against the real API until keys exist (rows are `skipped` without them). WhatsApp channel is a stub until step 3.
3. WhatsApp via WuzAPI: run WuzAPI locally in Docker Compose, create the SIA user (`POST /admin/users`), pair a test number by QR, capture real webhook payloads as fixtures, then build the HMAC signature scheme, inbound → agent, `WuzapiClient` outbound (text, documents, read receipts, typing), text-based consent, session-status monitor and admin re-pair endpoints, account linking by OTP. Outbound rate limit (per recipient and global) to avoid the number being flagged as spam.
   - **Status: MVP done** (`src/whatsapp`), without a paired number. `WhatsAppChannel` + `WuzapiWhatsAppChannel` (text, media, mark read, typing, session status; disabled unless `WUZAPI_URL` and `WUZAPI_USER_TOKEN` are set). `POST /api/v1/webhooks/whatsapp`: HMAC check (`WUZAPI_WEBHOOK_HMAC_KEY`, hex HMAC-SHA256 of the raw body), filtering, de-duplication by message id, encrypted storage in `whatsapp_messages`, media into S3 (`whatsapp/<uuid>`), read receipts; processing as a `whatsapp.inbound` job in the worker (mark read, typing, `InboundMessageHandler`, which answers with a fixed bilingual acknowledgement until the agent replaces it). Linking by OTP: `POST /api/v1/me/whatsapp/link-code`, then `LINK 123456` from WhatsApp. Session monitor (worker) emitting `whatsapp.session_lost`. Notifications' WhatsApp channel sends through it to linked numbers. Local WuzAPI: compose profile `whatsapp` (`docs/INFRASTRUCTURE_PLAN.md`). The webhook is checked with `WuzapiSignatureGuard`, not `@nestjs/webhooks` (needs a secret always and de-duplicates on the outbox's PostgreSQL/memory inbox; MongoDB's unique index does it here). Env names differ from §9.3: `WUZAPI_URL`, `WUZAPI_WEBHOOK_HMAC_KEY` (no `WHATSAPP_PROVIDER` until Phase 7).
   - **Operations: done** (`src/whatsapp`): admin re-pair routes `GET /admin/whatsapp/status`, `POST /admin/whatsapp/connect`, `GET /admin/whatsapp/qr` (no-store), `POST /admin/whatsapp/logout` (admins + super admins, audited; 503 while disabled; WuzAPI session endpoints taken from v1.1.2's source, untested against a live gateway); outbound rate limits per recipient and global (MongoDB counters: replies over the limit dropped and logged, notifications deferred to the next minute); inbound sweeper for messages left unprocessed (`WHATSAPP_SWEEP_AFTER_MINUTES`, at most 3 sweeps, then `failed`); admins and super admins notified on `whatsapp.session_lost` (critical) and `whatsapp.session_restored`; students' `GET /me/whatsapp` (linked or not, never the number) and `DELETE /me/whatsapp` (unlink).
   - Still to do: pair a test number and replace the source-derived fixtures with captured payloads (§5.1 note), and check the re-pair routes against it; (text-based consent: done with the agent, Phase 3); the institution's verified emergency numbers in `whatsapp.texts.ts`; the admin portal page for re-pairing (frontend).
4. Follow-ups: `@nestjs/schedule` + `@nestjs/locks` reminders; referral SLA escalation (e.g. not accepted within 48 h → notify admin).
   - **Status: done** (`src/follow-ups`). `follow_ups` collection (claimable, conditional status changes, encrypted staff notes, unique partial index against duplicate automatic follow-ups). Automatic follow-ups from the Response events with env delays: consent reminder (48 h), provider reminder (24 h) and SLA escalation to rights officers + admins at high priority (48 h) for referrals not accepted, info reminder (72 h), stale case nudge (7 d), resolved check-in (7 d); cancelled as soon as the case moves on and re-checked before sending. Executor in the worker every minute under a MongoDB lock (`Locks.acquire`, not `@OnOneInstance()`: see the Observe proxy issue in `AGENTS.md`), atomic claims, retries with backoff then `failed`, sent through `NotificationsService.dispatch` with en/fr `follow_up.*` templates (ref only). Staff routes `/triage/requests/:ref/follow-ups` (list, custom check-in for student or provider, cancel), provider view `/portal/requests/:ref/follow-ups`. The assistant's `schedule_follow_up` step schedules a student check-in (3 d) after filing a request. Events `follow_up.*`, audited.
   - Still to do: WhatsApp follow-ups after 24 h of silence need approved templates (Phase 7).

```bash
pnpm add @aws-sdk/client-sqs @nestjs/mail @nestjs/webhooks @nestjs/schedule @nestjs/locks
```
(WuzAPI needs no npm package: it's plain REST over `fetch`.)

### Phase 5: Cloud and security (≈ 1.5–2 weeks)
- Multi-stage `Dockerfile` (node:22-alpine, non-root user, `pnpm install --frozen-lockfile --prod`, `HEALTHCHECK`).
- **WuzAPI hosting:** App Runner can't hold a long-lived WhatsApp session with persistent storage, so run WuzAPI on one small **EC2** instance (e.g. `t4g.small`) with Docker Compose (WuzAPI + PostgreSQL) on an encrypted EBS volume, daily EBS snapshots, no public inbound port except what's needed, and `WUZAPI_ADMIN_TOKEN` / HMAC key from Secrets Manager. sia-be reaches it through an App Runner VPC connector (private IP); WuzAPI posts webhooks to sia-be's public URL with `WUZAPI_WEBHOOK_VERIFY_TLS=true`. Exactly one instance: a WhatsApp number can't be shared by two WuzAPI processes.
- Terraform (`infra/`): ECR, App Runner (api + worker), WuzAPI EC2 instance + security group + EBS, S3 bucket (KMS, private), SQS queues + DLQs, SES identity, Secrets Manager secrets, IAM roles (least privilege: the App Runner instance role gets only its bucket, queues, secrets and SES), CloudWatch log groups, alarms and dashboard, GitHub OIDC role. Remote state in S3 with locking.
- GitHub Actions (root `.github/workflows/`, path-filtered per §0):
  - `backend-ci.yml` (PRs touching `BE-backend/**`): lint → typecheck → tests + coverage → SonarQube scan → Trivy fs scan → Docker build.
  - `backend-deploy.yml` (push to `main`, `BE-backend/**`): build → Trivy image scan (fail on HIGH/CRITICAL) → push to ECR → App Runner deploy → smoke test `/health`.
  - `infra.yml` (`infra/**`): `terraform fmt -check`, `validate`, `plan` on PRs (plan posted as a comment); `apply` on `main` behind a GitHub environment approval.
- Cloudflare in front of the App Runner custom domain (proxied DNS, WAF rules, rate limiting on `/webhooks` and `/auth`).
- Backups: Atlas continuous backup / snapshots; restore drill documented.

### Phase 6: Testing and evaluation (≈ 1.5 weeks)
- Unit tests beside each service (status machines, policies, consent rules, redaction).
- e2e with Supertest against Atlas Local + LocalStack: full request → referral → accept → resolve flow; WhatsApp webhook with HMAC-signed WuzAPI fixtures and a mocked `WuzapiClient`.
- Security: OWASP ZAP baseline scan against staging; authz matrix tests (each role × each endpoint).
  - **Status: authz matrix done** (`test/authz-matrix.e2e-spec.ts` + `test/authz-matrix.table.ts`): every route read from the app's router × anonymous, student, other student, provider staff, other provider's staff, rights officer, admin, super admin; expected `pass` / 401 / 403 / ownership 404 per cell; a route without a row fails the suite. ZAP against staging is still to do (human step, needs staging).
- Performance: k6 on chat and list endpoints; target p95 < 500 ms for non-AI routes.
  - **Status: done locally** (`load/`, `pnpm run load:seed`, `load/README.md`; manual workflow `.github/workflows/backend-load.yml`). Directory, student requests, triage queue, notifications (gated: p95 < 500 ms per endpoint, < 1 % errors) and a chat turn on the fake model (reported only). Local 30 s smoke, 10 + 1 VUs on a busy shared machine: non-AI p95 113-209 ms, 0 % errors, chat turn p95 1.0-1.6 s. Needs `THROTTLE_LIMIT` raised on the API under test. The staging run is a human step.
- AI evaluation: answer grounding / relevance on the Q&A set; classification accuracy on labelled sample enquiries.
  - **Status: harnesses done, real data to write.** `pnpm run eval:rag` (Phase 3 step 3) and `pnpm run eval:classify` (`src/agent/evaluation/classify-eval.ts`): labelled enquiries in `test/fixtures/eval/classify/*.json` (single and multi-turn, en/fr, crisis cases) through the agent's own safety and classify steps; reports category and intent accuracy, accuracy per category and per language, confusion pairs, crisis recall and false crises, and multi-turn accuracy with and without history; `--min-accuracy`, `--min-intent-accuracy`, `--min-crisis-recall` exit 1 below the threshold. Only a SYNTHETIC set exists (27 cases); the real labelled set (anonymised enquiries labelled by rights officers) and a Gemini run are still to do.

### Phase 7: Migrate WhatsApp from WuzAPI to the official Cloud API (after MVP testing)
WuzAPI is for the MVP only. Once the MVP has been tested, switch to Meta's WhatsApp Business Cloud API (proposal §4.1). Because all WhatsApp code goes through the `WhatsAppChannel` interface, the migration adds a new adapter and changes config; the agent, conversations, consents and notifications stay the same.

**Start the Meta paperwork during the MVP** (it takes days to weeks):
- Meta developer account → create an app (type *Business*) → add the **WhatsApp** product. Note the **Phone Number ID** and **WhatsApp Business Account ID**.
- **Business verification** of the institution (or project owner) in Meta Business Manager, and **display name** approval.
- A **System User** with a permanent access token (`whatsapp_business_messaging`, `whatsapp_business_management`). App Settings → **App Secret**; choose a random **Verify Token**.
- Message templates for business-initiated messages (e.g. `referral_update`, `request_status`, `otp_code`, `follow_up_check_in`), submitted for approval.
- Phone number: a number registered in the WhatsApp phone app can't be registered on the Cloud API at the same time. Use a new number for production, or move the MVP number over (delete it from the app first, or check Meta's current coexistence option for WhatsApp Business app numbers).

**Code changes (`connect/whatsapp/cloud-api/`):**

| Concern | WuzAPI (MVP) | Cloud API (target) |
| --- | --- | --- |
| Webhook auth | `x-hmac-signature` (HMAC-SHA256, WuzAPI key) | `X-Hub-Signature-256: sha256=<hex>` (HMAC-SHA256, App Secret), plus `GET` handshake with `hub.mode`, `hub.verify_token`, `hub.challenge` |
| Inbound payload | WuzAPI `Message` event | `entry[].changes[].value.messages[]` |
| Outbound | `POST /chat/send/text` etc. | `POST https://graph.facebook.com/<version>/<phone-number-id>/messages` |
| Consent | text reply "YES" | interactive **reply buttons** (Yes / No) |
| Messages after 24 h of silence (follow-ups, status updates) | free-form text | **approved templates only** |
| Read / typing | `/chat/markread`, `/chat/presence` | `status: "read"` on the message (+ typing indicator) |
| Session | QR pairing, status monitor | none (token-based); remove the re-pair admin endpoints |
| Hosting | WuzAPI EC2 instance | none; delete the EC2 instance from Terraform after cut-over |

**Cut-over steps:**
1. Build and test the Cloud API adapter against Meta's test number (signed webhook fixtures in e2e tests).
2. Select the adapter with `WHATSAPP_PROVIDER=wuzapi | cloud_api`.
3. Announce the number change to students if the number changes; keep WuzAPI running in parallel for a short overlap so old chats get a "we've moved" reply.
4. Switch production config, watch error and delivery metrics, then decommission WuzAPI and delete its stored sessions and media.
5. Update the report: the proposal's Cloud API wording then matches the final build, and the WuzAPI MVP becomes a documented iteration.

---

## 9. Setting up every requirement

### 9.1 Local tools
| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | **22 LTS or later** | needed by the AI and LangChain libraries; pin in `.nvmrc` and `engines` |
| pnpm | 9+ | the lockfile is pnpm. Change the scripts that mention `npm` if you want consistency |
| Docker + Compose | latest | Atlas Local, LocalStack |
| AWS CLI v2, Terraform ≥ 1.9 | | infrastructure |
| A spare phone + SIM | | a dedicated WhatsApp number for SIA (never a personal number), linked to WuzAPI by QR |
| GitHub CLI (`gh`) | | optional |

Local `docker-compose.yml` services:
- `mongodb/mongodb-atlas-local`: MongoDB **with Atlas Vector Search** locally, port 27017.
- `localstack/localstack`: S3, SQS, SES, Secrets Manager, port 4566.
- `wuzapi` (built from the WuzAPI repo's Dockerfile, or its compose file) + `postgres` for its sessions, port 8080. Env: `WUZAPI_ADMIN_TOKEN`, `WUZAPI_GLOBAL_HMAC_KEY`, `WEBHOOK_FORMAT=json`, `DB_*`. Because WuzAPI runs in the same compose network, its webhook can point straight at `http://host.docker.internal:3000/api/v1/webhooks/whatsapp`; no public tunnel needed.

### 9.2 Accounts and external services (do these early: some need approval time)

1. **MongoDB Atlas**: create an organisation and project, an M0 (free) cluster for development or M10+ for production backups, a database user with least privilege, IP access list (App Runner egress: use a VPC connector + NAT with a fixed IP, or PrivateLink on M10+), The **Vector Search indexes** on `knowledge_chunks.embedding` are created by the app, one per vector size.
2. **Google AI Studio / Gemini API**: create an API key (`GEMINI_API_KEY`). For production, consider Vertex AI on a GCP project with billing, for data-handling terms. Check free-tier rate limits.
3. **WhatsApp via WuzAPI** (no Meta account or approvals needed):
   - Get a dedicated SIM and install WhatsApp (or WhatsApp Business app) on a phone; set the profile name and photo to "SIA".
   - Start WuzAPI (locally first). Generate secrets: `openssl rand -hex 32` for `WUZAPI_ADMIN_TOKEN`, the SIA user token and `WUZAPI_GLOBAL_HMAC_KEY` (≥ 32 chars).
   - Create the user: `POST /admin/users` with header `Authorization: <admin token>` and body `{"name":"sia","token":"<user token>","webhook":"<sia-be webhook URL>","events":"Message,ReadReceipt"}`.
   - Connect: `POST /session/connect` (header `Token: <user token>`), then `GET /session/qr` and scan the QR from the phone (WhatsApp → Linked devices). Check `GET /session/status` shows `loggedIn: true`.
   - The phone must stay powered and online occasionally, or WhatsApp unlinks the device after a period of inactivity.
   - The docs disagree on whether user routes take `Token:` or `Authorization:`; test both on the first call and fix the client accordingly.
4. **AWS account** (region close to Cameroon, e.g. `eu-west-1`; App Runner isn't offered in every region, so confirm availability, including `af-south-1`):
   - Enable MFA on root, create an admin IAM Identity Center user, set budgets and billing alarms.
   - **SES**: verify the sending domain (DKIM, SPF, DMARC) and request **production access** (it starts in sandbox mode).
   - The rest (S3, SQS, ECR, App Runner, Secrets Manager, CloudWatch, IAM) is created by Terraform. First create the **Terraform state bucket** and **GitHub OIDC provider** by hand or with a bootstrap stack.
5. **Africa's Talking**: account → sandbox app (username `sandbox` + API key) for development. For production: live app, **sender ID** registration for Cameroon, credit top-up. Check delivery rates to MTN and Orange Cameroon.
6. **Cloudflare**: add the domain, point DNS to the App Runner custom domain (proxied), enable WAF managed rules, set SSL mode to *Full (strict)*.
7. **GitHub**: repository, branch protection on `main`, secret scanning + push protection, Dependabot. Actions variables: `AWS_ROLE_ARN`, `AWS_REGION`, `ECR_REPOSITORY`. Secrets: `SONAR_TOKEN`.
8. **SonarQube**: SonarCloud (free for public repos) or self-hosted SonarQube Community in Docker. Create a project and token.
9. **NestJS Observe**: already linked (keys in `.env`). Add the same keys to Secrets Manager for production.

### 9.3 Environment variables (`.env.example`)

```dotenv
# App
NODE_ENV=development
PORT=3000
APP_URL=http://localhost:3000
FRONTEND_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173
RUN_MODE=api                # api | worker

# Database
MONGODB_URI=mongodb://localhost:27017/sia?directConnection=true

# Auth
AUTH_ACCESS_TOKEN_KEY=      # >= 32 random bytes (openssl rand -base64 48)
DATA_ENCRYPTION_KEY=        # 32 random bytes, base64 (openssl rand -base64 32); back it up

# AI
LLM_PROVIDER=               # and the other AI variables: docs/AI_PROVIDERS.md
GEMINI_API_KEY=
GEMINI_CHAT_MODEL=
GEMINI_EMBEDDING_MODEL=
EMBEDDING_DIMENSIONS=

# WhatsApp
WHATSAPP_PROVIDER=wuzapi    # wuzapi (MVP) | cloud_api (after Phase 7)
WUZAPI_BASE_URL=http://localhost:8080
WUZAPI_USER_TOKEN=          # the SIA user's token (Token header)
WUZAPI_ADMIN_TOKEN=         # only needed for admin re-pair / setup endpoints
WUZAPI_HMAC_KEY=            # same value as WuzAPI's WUZAPI_GLOBAL_HMAC_KEY (>= 32 chars)
WHATSAPP_MAX_OUTBOUND_PER_MINUTE=10          # per recipient
WHATSAPP_MAX_OUTBOUND_GLOBAL_PER_MINUTE=60   # whole number
WHATSAPP_SWEEP_AFTER_MINUTES=5

# AWS (in dev, LocalStack endpoint + dummy keys)
AWS_REGION=eu-west-1
AWS_ENDPOINT_URL=http://localhost:4566
AWS_ACCESS_KEY_ID=test
AWS_SECRET_ACCESS_KEY=test
S3_BUCKET_DOCUMENTS=sia-documents-dev
SQS_QUEUE_URL_NOTIFICATIONS=
SQS_QUEUE_URL_JOBS=
SES_FROM_ADDRESS=no-reply@example.edu

# SMS
AFRICASTALKING_USERNAME=sandbox
AFRICASTALKING_API_KEY=
AFRICASTALKING_SENDER_ID=

# Observe (already present)
OBSERVE_APP_KEY=
OBSERVE_APP_SECRET=
```

In production, App Runner gets these from Secrets Manager / SSM. `AWS_*` keys are **not** set; the instance role provides credentials.

---

## 10. Decisions

| # | Decision | Status |
| --- | --- | --- |
| D1 | AI layer | **Decided: LangGraph.js** (`@langchain/langgraph` + `@langchain/google-genai` for Gemini), as in the proposal. `interrupt()` and the MongoDB checkpointer provide the consent and staff-approval checkpoints |
| D2 | Auth store: custom MongoDB store for `@nestjs/authentication`, or hand-rolled JWT | Custom Mongo store: keeps the vetted token rotation, hashing and timing-safe sign-in; about 1–2 days of work |
| D3 | Queue: SQS (proposal) or Redis + BullMQ | SQS, as proposed (it's one of the "eight core AWS services"); LocalStack locally |
| D4 | Worker hosting: second App Runner service or ECS Fargate | Second App Runner service with a tiny `/health`. Simplest, and stays within the proposed services |
| D5 | Repository layout | **Decided: monorepo** `NovaVoltex2/SIA-` with `BE-backend/` and `FE-Frontend/` (§0). The frontend uses the backend's OpenAPI at `/docs` |
| D6b | WhatsApp gateway | **Decided: WuzAPI for the MVP, then the official WhatsApp Business Cloud API** once the MVP is tested (Phase 7). The final build matches the proposal; the WuzAPI stage is documented as an MVP iteration |
| D6 | AWS region | Check App Runner availability; `eu-west-1` (Ireland) is a safe default for latency to Cameroon |

---

## 11. Risks

| Risk | Mitigation |
| --- | --- |
| WuzAPI is unofficial (WhatsApp Web protocol): WhatsApp can **ban the number** for automated use, and protocol changes can break it until `whatsmeow` is updated | Dedicated number only; reply only to students who wrote first, no bulk sends; outbound rate limits; keep WuzAPI updated; session monitor + admin alert; web, email and SMS keep working if WhatsApp drops. WuzAPI is MVP-only: the planned move to the Cloud API (Phase 7) goes through the provider-neutral `WhatsAppChannel` interface, so only the adapter changes |
| Meta business verification and template approval delay the Cloud API migration | Start the Meta setup during the MVP, not after it (Phase 7 checklist) |
| Sensitive student messages pass through a self-hosted gateway | WuzAPI on a private EC2 instance, encrypted disk, HMAC-signed webhooks, TLS verification on, media moved to SIA's S3 and not retained in WuzAPI |
| Single WhatsApp session is a single point of failure | Status check every minute, alerting, documented re-pair procedure, EBS snapshots of the session DB |
| Gemini free-tier rate limits or outages | Retries with backoff, per-user rate limits, cached answers for FAQs, a "talk to a person" fallback |
| AI gives a wrong or harmful answer | Grounded RAG only, citations, refusal when retrieval is empty, crisis routing, staff approval on sensitive actions, evaluation set |
| Sensitive data leaks through notifications or logs | Generic notification text, log redaction, field-level encryption, audit logs |
| SES sandbox / SMS sender ID delays | Request early; email is sandbox-limited to verified addresses until approved |
| Scope too large for the semester | MVP order: Network → Requests/Referrals → Web chat RAG → Notifications (email + in-app) → WhatsApp → SMS → Insights → full DevSecOps |
