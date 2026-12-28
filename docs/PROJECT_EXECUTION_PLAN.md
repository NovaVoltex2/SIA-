# Project execution plan (backend)

What is done, in progress and blocked, phase by phase. The detailed design is
[`BE-backend/docs/IMPLEMENTATION_PLAN.md`](../BE-backend/docs/IMPLEMENTATION_PLAN.md); merge order is
[`PR_MERGE_ORDER.md`](../PR_MERGE_ORDER.md); human steps are in
[`DEVELOPMENT_CHECKPOINT.md`](DEVELOPMENT_CHECKPOINT.md).

Legend: ✅ merged · 🔵 PR open · 🟡 in progress · ⛔ blocked on a person · ⬜ not started

## Phase 0: foundation ✅
NestJS app, config validation, MongoDB, health probes, errors, logging, Observe, CI, Dockerfile.

## Phase 1: product decisions ⛔ (people)
Partner institutions, provider list, consent wording review, data retention: see the checkpoint.

## Phase 2: core platform
| Step | Status | PR |
| --- | --- | --- |
| 2.1 Auth, accounts, roles | ✅ | (in `main`) |
| Two-step login for staff | ✅ | #18 |
| Password reset and change | 🟡 | `feature/password-reset` |
| 2.2 SIA Network (directory, verification) | ✅ | (in `main`) |
| 2.3 SIA Response (requests, consent, referrals, notes) | ✅ | #1 |
| Local AWS emulation (S3, SQS, SES) | ✅ | #2 |
| 2.4 Files (attachments, presigned S3) | ✅ | #3 |
| 2.5 Audit trail | ✅ | #6 |
| 2.6 Insights v1 | ✅ | #4 |

## Phase 3: SIA Intelligence (AI) ✅ #9
LLM service (Gemini + deterministic fake for tests, PII redaction, token budgets), knowledge
base with queued ingestion (PDF, DOCX, text) and Atlas Vector Search, grounded answers with
citations, `eval:rag` harness, LangGraph agent (safety → classify → answer / suggest
providers → consent interrupt → request, staff approval for sensitive categories), web chat
over SSE, and WhatsApp messages from linked students routed to the same agent.
Built and tested without a Gemini key; real answers need `GEMINI_API_KEY` ⛔, and a real
50-question evaluation set ⛔.

## Phase 4: communications 🟡
| Step | Status |
| --- | --- |
| SQS queue service + worker | ✅ #7 |
| Notifications: in-app/SSE, email (SES SMTP), SMS (Africa's Talking adapter), preferences | ✅ #7 (SMS live sending ⛔ API key) |
| WhatsApp MVP via WuzAPI | ✅ #8 (phone pairing ⛔) |
| Follow-ups (scheduler + locks) | ✅ #11 |
| WhatsApp operations (sweeper, session alerts, unlink, re-pair, rate limits) | ✅ #13 |

## Phase 5: cloud and security
| Step | Status |
| --- | --- |
| Terraform (bootstrap, module, dev/prod) | ✅ #5, validated and linted; apply ⛔ AWS account |
| Deploy workflow (OIDC → ECR → App Runner) | ✅ #5; inert until repository variables exist ⛔ |
| Trivy dependency and image scans in CI | ✅ #5 |
| SonarCloud, Dependabot, branch protection | ⛔ repository settings / tokens |

## Phase 6: testing and evaluation 🟡
Authorization matrix over every route and k6 load tests: ✅ #15 (staging run ⛔ staging). Classifier evaluation `eval:classify`: ✅ #14 (synthetic set; real set ⛔). Still open: a 50-question RAG evaluation set (needs real institutional Q&A ⛔), usability testing.

## Phase 7: WhatsApp Cloud API ⛔
Needs a Meta Business account and a verified number.
