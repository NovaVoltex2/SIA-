// The user journeys the load test exercises. Each request carries a `name` tag (one threshold per
// endpoint) and a `kind` tag: `api` routes are gated (p95 < 500 ms, < 1 % errors), the `ai` chat
// turn is only reported.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import { Trend } from 'k6/metrics';

export const BASE_URL = (__ENV.BASE_URL || 'http://127.0.0.1:3940').replace(/\/$/, '');
const API = `${BASE_URL}/api/v1`;

/** Written by `pnpm run load:seed` (path relative to this file). */
export const fixtures = JSON.parse(open(__ENV.LOAD_FIXTURES || '../.fixtures.json'));

/** The assistant's turn, start to `done` (fake model locally). Reported, not gated. */
export const chatTurn = new Trend('chat_turn_duration', true);

const auth = (token) => ({ Authorization: `Bearer ${token}` });
const pick = (items) => items[Math.floor(Math.random() * items.length)];

/**
 * One seeded student per VU (`LOAD_STUDENTS` must be at least the total number of VUs), so two
 * VUs never share a conversation: a second turn on the same conversation is a 409 by design.
 */
export function student() {
  const students = fixtures.students;
  return students[(exec.vu.idInTest - 1) % students.length];
}

function get(path, name, token) {
  const res = http.get(`${API}${path}`, {
    headers: token ? auth(token) : {},
    tags: { name, kind: 'api' },
  });
  check(res, { [`${name} 200`]: (r) => r.status === 200 });
  return res;
}

/** Public directory: list, full-text search, filter by category, one listing. */
export function directory() {
  get('/categories', 'GET /categories');
  get(`/providers?page=${1 + Math.floor(Math.random() * 2)}&limit=10`, 'GET /providers');
  get(`/providers?q=${encodeURIComponent(fixtures.providerQuery)}&limit=10`, 'GET /providers?q');
  get(`/providers?category=${fixtures.category}&limit=10`, 'GET /providers?category');
  get(`/providers/${pick(fixtures.providerIds)}`, 'GET /providers/:id');
}

/** A student checks their requests and opens one. */
export function requests() {
  const s = student();
  get('/requests?limit=20', 'GET /requests', s.token);
  get(`/requests/${pick(s.refs)}`, 'GET /requests/:ref', s.token);
}

/** A rights officer pages the triage queue. */
export function triage() {
  get('/triage/requests?limit=20', 'GET /triage/requests', fixtures.officer.token);
  get(`/triage/requests?limit=20&category=${fixtures.category}`, 'GET /triage/requests?category', fixtures.officer.token);
}

/** The bell: unread count (polled by the web app) and the inbox. */
export function notifications() {
  const s = student();
  get('/notifications/unread-count', 'GET /notifications/unread-count', s.token);
  get('/notifications?limit=20', 'GET /notifications', s.token);
}

const QUESTIONS = [
  'What are the opening hours of the student affairs office?',
  'How do I ask for a transcript?',
  'Where can I get advice about my accommodation deposit?',
  'Quels sont les horaires de la bibliothèque ?',
];

/** One assistant turn: the reply streams as SSE; k6 waits for the end of the stream. */
export function chat() {
  const s = student();
  const res = http.post(
    `${API}/conversations/${s.conversationId}/messages`,
    JSON.stringify({ content: pick(QUESTIONS) }),
    {
      headers: { ...auth(s.token), 'Content-Type': 'application/json' },
      tags: { name: 'POST /conversations/:id/messages', kind: 'ai' },
      timeout: '60s',
    },
  );
  const ok = check(res, {
    'chat 200': (r) => r.status === 200,
    'chat done': (r) => typeof r.body === 'string' && r.body.includes('event: done'),
  });
  if (ok) chatTurn.add(res.timings.duration);
}
