# SIA portal (demo)

A small web app to try and test the SIA backend. What you see depends on the account you sign in with:

- **Students**: the assistant, help requests, consent, files, the service directory, notifications and WhatsApp linking.
- **Provider staff**: the cases students shared with their service, messages, case notes, files, and the service's own listing.
- **Rights officers**: the request queue and the reports.
- **Admins**: also student and staff accounts, invites, the directory, the knowledge documents and the WhatsApp gateway.
- **Super admins**: also the AI settings and the audit log.

It is a demo, not the product's web app (that is [`FE-Frontend/`](../FE-Frontend/)). It shares no code with the other folders and only talks to the backend over HTTP.

## Run it

You need Node 26, pnpm and the backend running (see the [root README](../README.md)).

```bash
cd Demo
pnpm install
pnpm run dev
```

Open http://localhost:5173 and create a student account. For the admin side, run `pnpm run admin:create` in `BE-backend` once and sign in with that account: it is a super admin and can create the others.

| Command | What it does |
| --- | --- |
| `pnpm run dev` | Development server on port 5173 |
| `pnpm run typecheck` | Type check only |
| `pnpm run build` | Type check and build into `dist/` |
| `pnpm run preview` | Serve the build on port 5173 |

**The port must be 5173.** The backend's `CORS_ORIGINS` and the local file bucket allow only that address by default, so `FE-Frontend` and this demo can't run at the same time. To use another port, change it in `vite.config.ts`, in the backend's `CORS_ORIGINS` and in the bucket's CORS rules.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `http://localhost:3000/api/v1` | The backend's API, with its prefix |

Copy `.env.example` to `.env.local` to change it. Never put a secret there: every `VITE_` value ends up in the browser.

What some screens need from the backend:

| To test | The backend needs |
| --- | --- |
| Services, and offers from the assistant | Providers in the directory: `pnpm run seed:network -- --samples` |
| Any admin screen | An admin account (`pnpm run admin:create`) |
| Knowledge documents, preparing another search model, follow-ups | The worker running |
| Staff invites | `WEB_APP_URL=http://localhost:5173`. Locally the email lands in Mailpit |
| Pairing WhatsApp | The gateway running, and the `WUZAPI_` values in the backend's `.env` |
| Password reset email | `WEB_APP_URL=http://localhost:5173`. Locally the email lands in Mailpit, http://localhost:8025 |
| Notifications by email, SMS or WhatsApp | The worker running. Notifications in the portal don't need it |
| Using a WhatsApp link code | A paired WhatsApp number |
| Accepting, answering or resolving a request | An account with the role Provider, linked to a provider (Accounts, as an admin). The steps are in [`PROVIDER_API_ENDPOINTS.md`](PROVIDER_API_ENDPOINTS.md#try-the-whole-journey) |

## Testing with it

- **API log** (top right, on every page) shows each call this tab made: status, time, request id, and what was sent and received. Failures are red and counted on the button. Passwords, tokens, API keys, pairing codes and one-time codes are replaced by `[hidden]`, and signed file links lose their signature.
- **Endpoints** lists every endpoint, the screen that uses it and how its last call went. The log and this list start empty after a page reload.
- Errors show the backend's own message, the status and the request id, which you can search for in the backend's log.
- Sign-in state is kept per browser tab, so two tabs can be two people, for example a student and an admin.

Sign-in routes allow 10 calls a minute. After that they answer 429, and the portal shows how long to wait.

## What the backend doesn't offer

The portal doesn't imitate these; the screens say so where it matters.

- Students can't edit their profile. An admin can change only a student's name and status.
- Accounts can't be deleted, only disabled.
- Admins have no route to create a student. "Add a student" uses the public sign-up and then ends the session that opens.
- The student list filters by status only: no search, no sorting. A student's requests filter by status only, newest first.
- A notification names the request, not the provider's case, so provider staff are sent to the list of cases.
- An archived provider can't be brought back, and an optional text (such as a description) can be changed but not emptied.
- Two-step login gives a key to type or a link to open, not a QR code.
- Chat messages can't carry files; files belong to a request.

## Code

```
src/
  api/          endpoints.ts (the list), client.ts (fetch, tokens, streams, uploads, downloads), log.ts, types.ts, admin-types.ts
  lib/          session, live notifications, formatting
  hooks/        loading data (use-query), running changes (use-action)
  components/   shared pieces; ui/ is shadcn/ui
  pages/        one file per screen; admin/ has the staff and admin ones, provider/ the provider staff ones
```

Every call goes through `call()` or `stream()` in `src/api/client.ts` with a key from `endpoints.ts`, such as `call('GET /requests', { query: { status } })`. That one path adds the token, renews it once when it expired, writes the log and turns failures into an `ApiError`.

To add an endpoint: add it to `endpoints.ts` and [`STUDENT_API_ENDPOINTS.md`](STUDENT_API_ENDPOINTS.md), [`PROVIDER_API_ENDPOINTS.md`](PROVIDER_API_ENDPOINTS.md) or [`ADMIN_API_ENDPOINTS.md`](ADMIN_API_ENDPOINTS.md), its response to `types.ts` or `admin-types.ts`, then call it from a page.

Tokens are kept in `sessionStorage`, which is fine for a demo but not for production.
