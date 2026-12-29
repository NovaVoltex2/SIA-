# SIA student portal (demo)

A small web app to try and test every student-facing endpoint of the SIA backend: the assistant, help requests, consent, files, the service directory, notifications, WhatsApp linking and accounts. An admin account also gets the student records.

It is a demo, not the product's web app (that is [`FE-Frontend/`](../FE-Frontend/)). It shares no code with the other folders and only talks to the backend over HTTP.

## Run it

You need Node 26, pnpm and the backend running (see the [root README](../README.md)).

```bash
cd Demo
pnpm install
pnpm run dev
```

Open http://localhost:5173 and create a student account.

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
| Student records | An admin account (`pnpm run admin:create`) |
| Password reset email | `WEB_APP_URL=http://localhost:5173`. Locally the email lands in Mailpit, http://localhost:8025 |
| Notifications by email, SMS or WhatsApp | The worker running. Notifications in the portal don't need it |
| Using a WhatsApp link code | A paired WhatsApp number |
| Accepting, answering or resolving a request | A provider account, through Swagger (`/docs`): this demo has no provider screens |

## Testing with it

- **API log** (top right, on every page) shows each call this tab made: status, time, request id, and what was sent and received. Failures are red and counted on the button. Passwords, tokens and one-time codes are replaced by `[hidden]`, and signed file links lose their signature.
- **Endpoints** lists every endpoint, the screen that uses it and how its last call went. The log and this list start empty after a page reload.
- Errors show the backend's own message, the status and the request id, which you can search for in the backend's log.
- Sign-in state is kept per browser tab, so two tabs can be two people, for example a student and an admin.

Sign-in routes allow 10 calls a minute. After that they answer 429, and the portal shows how long to wait.

## What the backend doesn't offer

The portal doesn't imitate these; the screens say so where it matters.

- Students can't edit their profile. An admin can change only a student's name and status.
- Accounts can't be deleted, only disabled.
- Admins have no route to create a student. "Add a student" uses the public sign-up and then ends the session that opens.
- The student list filters by status only: no search, no sorting. Requests filter by status only, newest first.
- Chat messages can't carry files; files belong to a request.

## Code

```
src/
  api/          endpoints.ts (the list), client.ts (fetch, tokens, streams, uploads), log.ts, types.ts
  lib/          session, live notifications, formatting
  hooks/        loading data (use-query), running changes (use-action)
  components/   shared pieces; ui/ is shadcn/ui
  pages/        one file per screen
```

Every call goes through `call()` or `stream()` in `src/api/client.ts` with a key from `endpoints.ts`, such as `call('GET /requests', { query: { status } })`. That one path adds the token, renews it once when it expired, writes the log and turns failures into an `ApiError`.

To add an endpoint: add it to `endpoints.ts` and [`STUDENT_API_ENDPOINTS.md`](STUDENT_API_ENDPOINTS.md), its response to `types.ts`, then call it from a page.

Tokens are kept in `sessionStorage`, which is fine for a demo but not for production.
