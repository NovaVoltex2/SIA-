# Pull request merge order

Integration branch: **`BE-develop`**. `main` gets `BE-develop` when a release is ready.
All PRs are reviewed and merged by a maintainer; agents never merge.

Most PRs are **stacked**: each one's base is the previous feature branch, so its diff shows only
its own changes. Merge them top to bottom. When you merge one into `BE-develop`, GitHub
retargets the next PR to `BE-develop` automatically if the merged branch is deleted ("Delete
branch" after merging). Otherwise change the next PR's base to `BE-develop` by hand before
merging it. Use **merge commits or rebase-merge**, not squash. A squash rewrites the commits
the next PR is built on, and that PR then shows conflicts.

| # | PR | Branch | Base | Depends on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | [#1](https://github.com/NovaVoltex2/SIA-/pull/1) SIA Response: requests, consent, referrals, case notes | `feature/sia-response` | `BE-develop` | – | Open, CI green |
| 2 | [#2](https://github.com/NovaVoltex2/SIA-/pull/2) Local AWS emulation (RustFS, ElasticMQ, Mailpit) | `feature/aws-emulation` | `feature/sia-response` | #1 | Open, CI green |
| 3 | [#3](https://github.com/NovaVoltex2/SIA-/pull/3) Files: attachments with presigned S3 URLs | `feature/files` | `feature/aws-emulation` | #2 | Open, CI green |
| 4 | [#4](https://github.com/NovaVoltex2/SIA-/pull/4) Insights: admin reports | `feature/insights` | `feature/files` | #3 | Open, CI green |
| 5 | [#6](https://github.com/NovaVoltex2/SIA-/pull/6) Audit trail | `feature/audit` | `feature/insights` | #4 | Open, CI green |
| 6 | [#7](https://github.com/NovaVoltex2/SIA-/pull/7) SQS queue, worker, notifications | `feature/notifications` | `feature/audit` | #6 | Open, CI green |
| 7 | [#8](https://github.com/NovaVoltex2/SIA-/pull/8) WhatsApp MVP (WuzAPI) | `feature/whatsapp` | `feature/notifications` | #7 | Open, CI green |
| 8 | [#9](https://github.com/NovaVoltex2/SIA-/pull/9) SIA Intelligence: LLM, knowledge base, LangGraph agent, chat | `feature/intelligence` | `feature/whatsapp` | #8 | Open, CI green |
| 9 | [#11](https://github.com/NovaVoltex2/SIA-/pull/11) Follow-ups: reminders, SLA escalation, staff check-ins | `feature/follow-ups` | `feature/intelligence` | #9 | Open, CI green |
| 10 | [#12](https://github.com/NovaVoltex2/SIA-/pull/12) Upload cleanup and staff invites by email | `feature/invites-cleanup` | `feature/follow-ups` | #11 | Open |
| 11 | [#13](https://github.com/NovaVoltex2/SIA-/pull/13) WhatsApp operations: sweeper, alerts, unlink, re-pair, rate limits | `feature/whatsapp-ops` | `feature/invites-cleanup` | #12 | Open |
| 12 | [#14](https://github.com/NovaVoltex2/SIA-/pull/14) Assistant: conversation history for safety, classify and summary; `eval:classify` | `feature/classifier-context` | `feature/whatsapp-ops` | #13 | Open |
| 13 | [#15](https://github.com/NovaVoltex2/SIA-/pull/15) Authorization matrix and k6 load tests | `feature/load-authz-tests` | `feature/classifier-context` | #14 | Open |
| – | [#5](https://github.com/NovaVoltex2/SIA-/pull/5) Terraform, deploy workflow, Trivy scans | `feature/terraform` | `feature/aws-emulation` | #2 only | Open, CI green. Independent of #3 to #6: merge any time after #2 |
| – | This PR: project tracking docs | `docs/project-tracking` | `BE-develop` | – | Docs only; merge any time |

Status is as of 2026-12-20. #12 to #15 were opened on 2026-12-20; the top of the stack (#15) passed 347 unit and 177 e2e tests locally. On 2026-12-19 #7 and #8 gained a fix for their scheduled jobs (`Locks.acquire` instead of `@OnOneInstance`), and #8 and #9 were rebased onto it; check each PR for current CI.

## Before each merge

1. CI is green (`Backend CI`; `Infrastructure CI` for `infra/`).
2. The PR's base is `BE-develop` (retargeted after the previous merge).
3. Read "For review" in the PR description: each lists the decisions waiting for a maintainer.

## After merging into `BE-develop`

```bash
git fetch origin
git checkout BE-develop && git pull
docker compose up -d && cd BE-backend && pnpm install && pnpm run infra:init
pnpm run typecheck && pnpm test && pnpm run test:e2e
```
