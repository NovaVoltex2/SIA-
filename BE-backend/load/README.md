# Load tests (k6)

Plan Phase 6: "k6 on chat and list endpoints; target p95 < 500 ms for non-AI routes".

- `api.js`: the runner. A `constant-vus` scenario (`api`) where each iteration is one visit doing a random flow, plus a `chat` scenario with assistant turns.
- `lib/flows.js`: the flows. `directory` (public categories, provider list, search, category filter, one listing), `requests` (a student's list and one request), `triage` (a rights officer's queue), `notifications` (unread count and inbox), `chat` (one assistant turn, streamed as SSE, on whatever model the API runs: the fake one locally).

Thresholds (the run fails if they're crossed):

| Metric | Threshold |
| --- | --- |
| `http_req_duration{kind:api}` (all non-AI requests) | p95 < 500 ms |
| `http_req_duration{name:<endpoint>}` (each endpoint) | p95 < 500 ms |
| `http_req_failed{kind:api}` | < 1 % |
| `checks` (status 200, and the chat stream reaching `done`) | > 99 % |

The chat turn is **reported, not gated**: `chat_turn_duration` (a custom trend) and its requests are tagged `kind:ai`, outside the thresholds. With Gemini it measures the model more than the API.

## Data: `pnpm run load:seed`

Creates synthetic data and writes `load/.fixtures.json` (gitignored: it holds access tokens):

- category `load-test`, providers `Load Test Provider 01..20` (verified, so the directory lists them),
- students `student<N>@load.sia.invalid` with 5 submitted requests and 10 in-app notifications each, and one web conversation,
- a rights officer `officer@load.sia.invalid`.

It is idempotent (accounts, providers and conversations are reused; requests and notifications are topped up) and refuses to run with `NODE_ENV=production`. Sizes: `LOAD_STUDENTS` (20), `LOAD_PROVIDERS` (20), `LOAD_REQUESTS_PER_STUDENT` (5), `LOAD_NOTIFICATIONS_PER_STUDENT` (10); output path `LOAD_FIXTURES`.

Nobody signs in during the test: the seed issues access tokens itself with the environment's `AUTH_ACCESS_TOKEN_KEY` (the API must use the same key) and they last `AUTH_ACCESS_TOKEN_TTL`, so seed shortly before the run with a TTL longer than it; `api.js` stops at once if the tokens are about to expire. Each VU uses its own student (a second turn on the same conversation is a 409 by design), so `LOAD_STUDENTS` must be at least `VUS + CHAT_VUS`.

## Rate limits

The global limit (`THROTTLE_LIMIT` requests per `THROTTLE_TTL_MS`, default 100 per minute) counts per signed-in user, and per IP for anonymous calls. From one load generator, the public directory (one IP) and the single rights officer go past it within seconds: a 30 s smoke with the defaults had 43 % of requests answered 429. Raise the limit on the API under test for the run, e.g. `THROTTLE_LIMIT=1000000`. That is the existing setting, so nothing load-test-only reaches the app; on staging, put it back afterwards. Real users come from many IPs and accounts, so the limit says nothing about capacity. Routes with their own `@Throttle()` (sign-in, link codes) keep their limits, and the test doesn't call them.

## Run locally

k6 isn't needed on the machine: the official image works (`grafana/k6`). With Docker Desktop, `--network host` doesn't reach the host; use `host.docker.internal` (on plain Docker Engine on Linux, `--network host` with `127.0.0.1` works).

```sh
# 1. An API on port 3940 with its own database, the fake model and the limit raised
#    (the infra from docker-compose.yml must be up). Same env for the seed and the API.
export NODE_ENV=development PORT=3940 LLM_PROVIDER=fake THROTTLE_LIMIT=1000000 AUTH_ACCESS_TOKEN_TTL=1h \
  MONGODB_URI='mongodb://127.0.0.1:27017/sia_load?directConnection=true'
pnpm run load:seed          # builds, seeds, writes load/.fixtures.json
node --env-file=.env dist/main.js &   # variables exported above win over .env

# 2. Smoke: 10 VUs for 30 s + 1 chat VU
docker run --rm --user "$(id -u):$(id -g)" -v "$PWD/load:/load" grafana/k6 run \
  -e BASE_URL=http://host.docker.internal:3940 --summary-export /load/results/smoke.json /load/api.js
# or, with k6 installed: k6 run load/api.js
```

Options (`-e NAME=value`): `BASE_URL` (default `http://127.0.0.1:3940`), `VUS` (10), `DURATION` (30s), `CHAT_VUS` (1; 0 turns chat off), `FLOWS` (any of `directory,requests,triage,notifications`), `LOAD_FIXTURES`.

Observed on a developer machine shared with other jobs (load average ~15-20), 30 s, 10 + 1 VUs, fake model: 0 % errors; non-AI p95 between 113 ms and 209 ms over two runs (slowest endpoint `GET /requests/:ref`, p95 303 ms in the busier run); chat turn p95 1.0-1.6 s.

## Staging (a human step)

Against a deployed staging API, from a machine allowed to reach it:

1. Agree on a window: the test adds synthetic accounts and data to staging's database.
2. Set `THROTTLE_LIMIT` high on the staging API for the window (and back afterwards).
3. Run the seed with staging's environment (its `MONGODB_URI`, `AUTH_ACCESS_TOKEN_KEY` and `DATA_ENCRYPTION_KEY`, `NODE_ENV` other than `production`), e.g. from a shell that has them: `pnpm run load:seed`.
4. `k6 run -e BASE_URL=https://<staging host> -e VUS=50 -e DURATION=5m load/api.js`. Behind Cloudflare, check its bot/rate rules don't block the generator.
5. Keep the summary (`--summary-export`) with the release notes. On staging the chat uses Gemini: lower `CHAT_VUS` or set it to 0 to keep the cost down.
6. The synthetic data is easy to find (`@load.sia.invalid`, `Load Test Provider`, category `load-test`) if it must be removed.

## CI

`.github/workflows/backend-load.yml` runs the same smoke against an API started in the job (fake model, emulators as in `backend-ci.yml`). Manual only (Actions → Backend load smoke → Run workflow), never on push.
