// SIA API load test (plan Phase 6: p95 < 500 ms for non-AI routes). See load/README.md.
//
//   k6 run load/api.js                              # smoke: 10 VUs for 30 s + 1 chat VU
//   k6 run -e VUS=50 -e DURATION=5m load/api.js     # longer run
//   k6 run -e FLOWS=directory,notifications load/api.js
//
// Env: BASE_URL (default http://127.0.0.1:3940), VUS, DURATION, CHAT_VUS (0 turns chat off),
// FLOWS (comma-separated subset of directory, requests, triage, notifications), LOAD_FIXTURES.
import { sleep } from 'k6';
import exec from 'k6/execution';
import * as flows from './lib/flows.js';

const VUS = Number(__ENV.VUS || 10);
const CHAT_VUS = Number(__ENV.CHAT_VUS ?? 1);
const DURATION = __ENV.DURATION || '30s';
const ALL_FLOWS = ['directory', 'requests', 'triage', 'notifications'];
const FLOWS = (__ENV.FLOWS || ALL_FLOWS.join(',')).split(',').map((f) => f.trim()).filter(Boolean);
for (const flow of FLOWS) {
  if (!ALL_FLOWS.includes(flow)) throw new Error(`Unknown flow "${flow}" (known: ${ALL_FLOWS.join(', ')})`);
}

/** Endpoints each flow calls: one p95 threshold per endpoint, so a slow one is named. */
const ENDPOINTS = {
  directory: ['GET /categories', 'GET /providers', 'GET /providers?q', 'GET /providers?category', 'GET /providers/:id'],
  requests: ['GET /requests', 'GET /requests/:ref'],
  triage: ['GET /triage/requests', 'GET /triage/requests?category'],
  notifications: ['GET /notifications/unread-count', 'GET /notifications'],
};

const thresholds = {
  // The gate: non-AI routes as a whole, then each endpoint.
  'http_req_duration{kind:api}': ['p(95)<500'],
  'http_req_failed{kind:api}': ['rate<0.01'],
  checks: ['rate>0.99'],
};
for (const flow of FLOWS) {
  for (const name of ENDPOINTS[flow]) thresholds[`http_req_duration{name:${name}}`] = ['p(95)<500'];
}

const scenarios = {
  api: { executor: 'constant-vus', vus: VUS, duration: DURATION, exec: 'api' },
};
if (CHAT_VUS > 0) {
  scenarios.chat = { executor: 'constant-vus', vus: CHAT_VUS, duration: DURATION, exec: 'chatTurn' };
}

export const options = {
  scenarios,
  thresholds,
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const { fixtures } = flows;
  if (Date.parse(fixtures.tokensExpireAt) < Date.now() + 60_000) {
    exec.test.abort(`The seeded tokens expire at ${fixtures.tokensExpireAt}: run pnpm run load:seed again`);
  }
  if (fixtures.students.length < VUS + CHAT_VUS) {
    exec.test.abort(`${VUS + CHAT_VUS} VUs need at least that many seeded students (LOAD_STUDENTS)`);
  }
}

/** Each iteration is one visit: a random flow, then a short pause. */
export function api() {
  const flow = FLOWS[Math.floor(Math.random() * FLOWS.length)];
  flows[flow]();
  sleep(0.2 + Math.random() * 0.3);
}

export function chatTurn() {
  flows.chat();
  sleep(1);
}
