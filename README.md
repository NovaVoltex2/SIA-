# SIA: Student Intelligence & Assistance

*Intelligence that connects. Assistance that matters.*

A secure, cloud-native, AI-assisted student support platform. Students reach verified institutional information and support providers through WhatsApp and the web; administrators and support providers manage requests, referrals and follow-ups in dedicated portals.

## Repository layout

| Folder | What it holds |
| --- | --- |
| [`BE-backend/`](BE-backend/) | API and worker: NestJS 12, MongoDB Atlas, LangGraph + Gemini (RAG), WhatsApp, notifications |
| [`FE-Frontend/`](FE-Frontend/) | React web app: student interface, provider portal, admin dashboard |
| [`Demo/`](Demo/) | Standalone demo portal to try and test the student, provider, staff and admin endpoints |
| [`infra/`](infra/) | Terraform for AWS (App Runner, ECR, S3, SQS, SES, Secrets Manager, IAM, CloudWatch) |
| [`docs/`](docs/) | Proposal, architecture diagrams, decision records |
| `.github/` | CI/CD workflows (path-filtered per app), PR template |

The backend implementation and setup plan is in [`BE-backend/docs/IMPLEMENTATION_PLAN.md`](BE-backend/docs/IMPLEMENTATION_PLAN.md).

## Running locally

Backend (Node.js 24+, pnpm 12, Docker):

```bash
docker compose up -d         # MongoDB, S3 (RustFS), SQS (ElasticMQ), email (Mailpit)
cd BE-backend
cp .env.example .env         # then set AUTH_ACCESS_TOKEN_KEY and DATA_ENCRYPTION_KEY
pnpm install
pnpm run infra:init          # local bucket and queues (idempotent)
pnpm run start:dev           # API at http://localhost:3000/api/v1, docs at /docs, probes at /health and /ready
pnpm test && pnpm run test:e2e
```

Local AWS emulation, consoles and troubleshooting: [`docs/INFRASTRUCTURE_PLAN.md`](docs/INFRASTRUCTURE_PLAN.md). Moving to AWS: [`docs/AWS_MIGRATION_GUIDE.md`](docs/AWS_MIGRATION_GUIDE.md).

Frontend: see [`FE-Frontend/README.md`](FE-Frontend/README.md).

## Security

This repository is public. Never commit `.env` files, keys or tokens: secrets live in GitHub Actions secrets and AWS Secrets Manager.
