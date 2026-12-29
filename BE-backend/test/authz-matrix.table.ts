/**
 * The authorization matrix: every route of the app × every kind of caller, and the outcome
 * expected from authentication + authorization. `test/authz-matrix.e2e-spec.ts` discovers the
 * routes from the running app's router and fails for any route missing here, so a new route
 * needs a row (AGENTS.md).
 *
 * Outcomes:
 * - `pass`: got past authentication and authorization. Any status but 401, 403, 404 and 5xx:
 *   bodies are deliberately invalid by default (`[]`), so 400 is a normal `pass`.
 * - `401`: no or bad credentials. `403`: the route's `@Can()` refused the role.
 * - `404`: the role may use the route, but the record isn't theirs (ownership is checked in
 *   services, which answer 404 so others' records can't be detected).
 *
 * Callers (`Principal`): `student` owns the fixture case and `provider` is staff of the provider
 * the case was referred to (with documents consent); `other_student` and `other_provider` are the
 * same roles without any link to it, so their 404s show ownership checks. `rights_officer` has no
 * provider (no portal access). Ownership is only visible where the handler runs: a route whose
 * body fails validation answers 400 to owners and others alike (validation runs before the
 * service), unless the row sends a valid `body`.
 */

export const PRINCIPALS = [
  'anonymous',
  'student',
  'other_student',
  'provider',
  'other_provider',
  'rights_officer',
  'admin',
  'super_admin',
] as const;
export type Principal = (typeof PRINCIPALS)[number];

export type Outcome = 'pass' | 401 | 403 | 404;
export type Expectation = Record<Principal, Outcome>;

/** A case: the student's request, referred to the provider with every consent scope. */
export interface CaseFixture {
  ref: string;
  referralId: string;
  consentId: string;
  /** A `ready` attachment of the request. */
  attachmentId: string;
  /** A scheduled custom follow-up (student check-in). */
  followUpId: string;
}

/** What the spec builds once (and factories for rows whose call changes or removes the record). */
export interface Fixture {
  case: CaseFixture;
  categorySlug: string;
  /** The provider the case went to (`provider` is its staff), with one service. */
  providerId: string;
  serviceId: string;
  conversationId: string;
  /** The student's in-app notification. */
  notificationId: string;
  knowledgeId: string;
  /** A staff account an admin may view and change. */
  userId: string;
  newCase(): Promise<CaseFixture>;
  newAttachment(c: CaseFixture): Promise<string>;
  newFollowUp(c: CaseFixture): Promise<string>;
  newKnowledge(): Promise<string>;
  /** A pending staff invite (rights officer) created by an admin. */
  newInvite(): Promise<string>;
  /** A fresh verified provider with one service (for archive / remove-service). */
  newProvider(): Promise<{ id: string; serviceId: string }>;
  /** A fresh service on the fixture provider. */
  newServiceOnProvider(): Promise<string>;
}

export type Params = Record<string, string>;

export interface MatrixRow {
  expect: Expectation;
  /** Values for the route's `:params`. */
  params?: (f: Fixture) => Params;
  /**
   * For calls that change or remove their record when they pass: builds the params again before
   * each caller's request, so callers don't see each other's effects.
   */
  fresh?: (f: Fixture) => Promise<Params>;
  /** A body for POST/PUT/PATCH (default `[]`: invalid everywhere, so nothing is written). */
  body?: (f: Fixture) => unknown;
}

// ── Shorthands ────────────────────────────────────────────────────────────────

const all = (outcome: Outcome): Expectation =>
  Object.fromEntries(PRINCIPALS.map((p) => [p, outcome])) as Expectation;

/** Anyone, signed in or not. */
const PUBLIC = all('pass');
/** Any signed-in account. */
const SIGNED_IN: Expectation = { ...all('pass'), anonymous: 401 };
/** Only these callers pass; other signed-in callers get 403, anonymous 401. */
const only = (...who: Principal[]): Expectation => ({
  ...all(403),
  anonymous: 401,
  ...Object.fromEntries(who.map((p) => [p, 'pass'])),
});

const STUDENTS = only('student', 'other_student');
const PORTAL = only('provider', 'other_provider');
const TRIAGE = only('rights_officer', 'admin', 'super_admin');
const STAFF = only('provider', 'other_provider', 'rights_officer', 'admin', 'super_admin');
const ADMINS = only('admin', 'super_admin');

/** The student's own record: other students get 404. */
const STUDENT_OWNED: Expectation = { ...STUDENTS, other_student: 404 };
/** The provider's own referral or listing: other providers' staff get 404. */
const PROVIDER_OWNED: Expectation = { ...PORTAL, other_provider: 404 };
/** The student's own row on a route any signed-in account may call. */
const OWN_ROW: Expectation = { ...all(404), anonymous: 401, student: 'pass' };

// ── Param helpers ─────────────────────────────────────────────────────────────

const ref = (f: Fixture) => ({ ref: f.case.ref });
const referral = (f: Fixture) => ({ ref: f.case.ref, referralId: f.case.referralId });
const portalReferral = (f: Fixture) => ({ id: f.case.referralId });
const attachment = (f: Fixture) => ({ ref: f.case.ref, id: f.case.attachmentId });
const knowledge = (f: Fixture) => ({ id: f.knowledgeId });
const provider = (f: Fixture) => ({ id: f.providerId });
const freshReferral = async (f: Fixture) => ({ id: (await f.newCase()).referralId });

// ── The matrix ────────────────────────────────────────────────────────────────

/** Keyed `METHOD /path` with the router's path syntax (`:param`). */
export const MATRIX: Record<string, MatrixRow> = {
  // Probes and the OpenAPI document (Swagger UI routes exist while SWAGGER_ENABLED, as in e2e).
  'GET /health': { expect: PUBLIC },
  'GET /ready': { expect: PUBLIC },
  'GET /docs': { expect: PUBLIC },
  'GET /docs/': { expect: PUBLIC },
  'GET /docs/index.html': { expect: PUBLIC },
  // Registered by SwaggerModule, but swagger-ui-dist ships no LICENSE file: 404 for everyone.
  'GET /docs/LICENSE': { expect: all(404) },
  'GET /docs/swagger-ui-init.js': { expect: PUBLIC },
  'GET /docs/docs/swagger-ui-init.js': { expect: PUBLIC },
  'GET /docs-json': { expect: PUBLIC },
  'GET /docs-yaml': { expect: PUBLIC },

  // Sign-in
  'POST /api/v1/auth/register': { expect: PUBLIC },
  'POST /api/v1/auth/sign-in': { expect: PUBLIC },
  'POST /api/v1/auth/refresh': { expect: PUBLIC },
  'POST /api/v1/auth/sign-out': { expect: PUBLIC },
  'GET /api/v1/auth/me': { expect: SIGNED_IN },
  'POST /api/v1/auth/password/forgot': { expect: PUBLIC },
  'POST /api/v1/auth/password/reset': { expect: PUBLIC },
  'POST /api/v1/auth/password/change': { expect: SIGNED_IN },
  // Two-step login: staff. The last three also need a sign-in that used a second factor, which
  // these callers don't have: authentication answers 401 before the role is checked.
  'GET /api/v1/auth/mfa': { expect: STAFF },
  'POST /api/v1/auth/mfa/enroll': { expect: STAFF },
  'POST /api/v1/auth/mfa/confirm': { expect: STAFF },
  'POST /api/v1/auth/mfa/replace': { expect: all(401) },
  'POST /api/v1/auth/mfa/recovery-codes': { expect: all(401) },
  'POST /api/v1/auth/mfa/disable': { expect: all(401) },

  // Accounts
  'POST /api/v1/admin/users': { expect: ADMINS },
  'GET /api/v1/admin/users': { expect: ADMINS },
  // Staff invites: admins; accepting is public (the token is the credential)
  'POST /api/v1/admin/invites': { expect: ADMINS },
  'GET /api/v1/admin/invites': { expect: ADMINS },
  'DELETE /api/v1/admin/invites/:id': { expect: ADMINS, fresh: async (f) => ({ id: await f.newInvite() }) },
  'POST /api/v1/admin/invites/:id/resend': { expect: ADMINS, fresh: async (f) => ({ id: await f.newInvite() }) },
  'POST /api/v1/invites/accept': { expect: PUBLIC },
  'GET /api/v1/admin/users/:id': { expect: ADMINS, params: (f) => ({ id: f.userId }) },
  'PATCH /api/v1/admin/users/:id': { expect: ADMINS, params: (f) => ({ id: f.userId }) },
  // Signs the account out: nothing else uses this one's session.
  'DELETE /api/v1/admin/users/:id/mfa': { expect: ADMINS, params: (f) => ({ id: f.userId }) },

  // SIA Network: public directory
  'GET /api/v1/categories': { expect: PUBLIC },
  'GET /api/v1/providers': { expect: PUBLIC },
  'GET /api/v1/providers/:id': { expect: PUBLIC, params: provider },

  // SIA Network: admin
  'GET /api/v1/admin/categories': { expect: ADMINS },
  'POST /api/v1/admin/categories': { expect: ADMINS },
  'PATCH /api/v1/admin/categories/:slug': { expect: ADMINS, params: (f) => ({ slug: f.categorySlug }) },
  'POST /api/v1/admin/providers': { expect: ADMINS },
  'GET /api/v1/admin/providers': { expect: ADMINS },
  'GET /api/v1/admin/providers/:id': { expect: ADMINS, params: provider },
  'PATCH /api/v1/admin/providers/:id': { expect: ADMINS, params: provider },
  'DELETE /api/v1/admin/providers/:id': {
    expect: ADMINS,
    fresh: async (f) => ({ id: (await f.newProvider()).id }),
  },
  'POST /api/v1/admin/providers/:id/verify': { expect: ADMINS, params: provider },
  'POST /api/v1/admin/providers/:id/reject': { expect: ADMINS, params: provider },
  'POST /api/v1/admin/providers/:id/services': { expect: ADMINS, params: provider },
  'PATCH /api/v1/admin/providers/:id/services/:serviceId': {
    expect: ADMINS,
    params: (f) => ({ id: f.providerId, serviceId: f.serviceId }),
  },
  'DELETE /api/v1/admin/providers/:id/services/:serviceId': {
    expect: ADMINS,
    fresh: async (f) => {
      const created = await f.newProvider();
      return { id: created.id, serviceId: created.serviceId };
    },
  },

  // SIA Network: provider portal (each staff member edits their own listing)
  'GET /api/v1/portal/provider': { expect: PORTAL },
  'PATCH /api/v1/portal/provider': { expect: PORTAL },
  'POST /api/v1/portal/provider/services': { expect: PORTAL },
  'PATCH /api/v1/portal/provider/services/:serviceId': {
    expect: PROVIDER_OWNED,
    params: (f) => ({ serviceId: f.serviceId }),
    body: () => ({ hours: 'Mon-Fri 8-16' }),
  },
  'DELETE /api/v1/portal/provider/services/:serviceId': {
    expect: PROVIDER_OWNED,
    fresh: async (f) => ({ serviceId: await f.newServiceOnProvider() }),
  },

  // SIA Response: students
  'POST /api/v1/requests': { expect: STUDENTS },
  'GET /api/v1/requests': { expect: STUDENTS },
  'GET /api/v1/requests/:ref': { expect: STUDENT_OWNED, params: ref },
  'POST /api/v1/requests/:ref/withdraw': { expect: STUDENTS, params: ref },
  'POST /api/v1/requests/:ref/close': { expect: STUDENTS, params: ref },
  'POST /api/v1/requests/:ref/referrals/:referralId/consent': { expect: STUDENTS, params: referral },
  // Bodyless: the referral is already sent, so the owner gets 409.
  'POST /api/v1/requests/:ref/referrals/:referralId/decline-consent': { expect: STUDENT_OWNED, params: referral },
  'POST /api/v1/requests/:ref/consents/:consentId/revoke': {
    expect: STUDENT_OWNED,
    fresh: async (f) => {
      const c = await f.newCase();
      return { ref: c.ref, consentId: c.consentId };
    },
  },
  'GET /api/v1/requests/:ref/referrals/:referralId/messages': { expect: STUDENT_OWNED, params: referral },
  'POST /api/v1/requests/:ref/referrals/:referralId/messages': {
    expect: STUDENT_OWNED,
    params: referral,
    body: () => ({ body: 'Authz matrix message' }),
  },

  // SIA Response: triage
  'GET /api/v1/triage/requests': { expect: TRIAGE },
  'GET /api/v1/triage/requests/:ref': { expect: TRIAGE, params: ref },
  'POST /api/v1/triage/requests/:ref/triage': { expect: TRIAGE, params: ref },
  'POST /api/v1/triage/requests/:ref/referrals': { expect: TRIAGE, params: ref },
  'POST /api/v1/triage/requests/:ref/escalate': { expect: TRIAGE, params: ref },
  'POST /api/v1/triage/requests/:ref/close': { expect: TRIAGE, params: ref },
  // Every provider's notes: rights officers only, never admins.
  'GET /api/v1/triage/requests/:ref/notes': { expect: only('rights_officer'), params: ref },

  // SIA Response: provider portal
  'GET /api/v1/portal/referrals': { expect: PORTAL },
  'GET /api/v1/portal/referrals/:id': { expect: PROVIDER_OWNED, params: portalReferral },
  'POST /api/v1/portal/referrals/:id/accept': { expect: PROVIDER_OWNED, fresh: freshReferral },
  'POST /api/v1/portal/referrals/:id/request-info': { expect: PORTAL, params: portalReferral },
  'POST /api/v1/portal/referrals/:id/redirect': { expect: PORTAL, params: portalReferral },
  'POST /api/v1/portal/referrals/:id/decline': { expect: PORTAL, params: portalReferral },
  'GET /api/v1/portal/referrals/:id/messages': { expect: PROVIDER_OWNED, params: portalReferral },
  'POST /api/v1/portal/referrals/:id/messages': {
    expect: PROVIDER_OWNED,
    params: portalReferral,
    body: () => ({ body: 'Authz matrix reply' }),
  },
  'PATCH /api/v1/portal/requests/:ref/status': { expect: PORTAL, params: ref },
  'GET /api/v1/portal/requests/:ref/notes': { expect: PROVIDER_OWNED, params: ref },
  'POST /api/v1/portal/requests/:ref/notes': {
    expect: PROVIDER_OWNED,
    params: ref,
    body: () => ({ body: 'Authz matrix note' }),
  },

  // Files
  'POST /api/v1/requests/:ref/attachments/upload-url': {
    expect: STUDENT_OWNED,
    params: ref,
    body: () => ({ filename: 'matrix.pdf', contentType: 'application/pdf', size: 10 }),
  },
  // Bodyless: the owner's attachment is already ready, so confirming it again is a 409.
  'POST /api/v1/requests/:ref/attachments/:id/confirm': { expect: STUDENT_OWNED, params: attachment },
  'GET /api/v1/requests/:ref/attachments': { expect: STUDENT_OWNED, params: ref },
  'GET /api/v1/requests/:ref/attachments/:id/download-url': { expect: STUDENT_OWNED, params: attachment },
  'DELETE /api/v1/requests/:ref/attachments/:id': {
    expect: STUDENT_OWNED,
    fresh: async (f) => ({ ref: f.case.ref, id: await f.newAttachment(f.case) }),
  },
  'GET /api/v1/portal/requests/:ref/attachments': { expect: PROVIDER_OWNED, params: ref },
  'GET /api/v1/portal/requests/:ref/attachments/:id/download-url': { expect: PROVIDER_OWNED, params: attachment },
  'GET /api/v1/triage/requests/:ref/attachments': { expect: TRIAGE, params: ref },
  'GET /api/v1/triage/requests/:ref/attachments/:id/download-url': { expect: TRIAGE, params: attachment },

  // SIA Insights (aggregates: admins and rights officers)
  'GET /api/v1/admin/insights/overview': { expect: TRIAGE },
  'GET /api/v1/admin/insights/requests-by-category': { expect: TRIAGE },
  'GET /api/v1/admin/insights/response-times': { expect: TRIAGE },
  'GET /api/v1/admin/insights/referral-outcomes': { expect: TRIAGE },
  'GET /api/v1/admin/insights/providers/load': { expect: TRIAGE },
  'GET /api/v1/admin/insights/export.csv': { expect: TRIAGE },

  // Audit trail: super admins only
  'GET /api/v1/admin/audit-logs': { expect: only('super_admin') },

  // The assistant's chat model: super admins only (DELETE only restores the default)
  'GET /api/v1/admin/ai-model': { expect: only('super_admin') },
  'PUT /api/v1/admin/ai-model': { expect: only('super_admin') },
  'DELETE /api/v1/admin/ai-model': { expect: only('super_admin') },
  'GET /api/v1/admin/ai': { expect: only('super_admin') },
  'GET /api/v1/admin/ai/usage': { expect: only('super_admin') },
  'PUT /api/v1/admin/ai/providers/:name': { expect: only('super_admin'), params: () => ({ name: 'nobody' }) },
  'DELETE /api/v1/admin/ai/providers/:name': { expect: only('super_admin'), params: () => ({ name: 'Not-Valid' }) },
  'POST /api/v1/admin/ai/providers/:name/test': { expect: only('super_admin'), params: () => ({ name: 'fake' }) },
  'PUT /api/v1/admin/ai/routes/:capability': { expect: only('super_admin'), params: () => ({ capability: 'chat' }) },
  'DELETE /api/v1/admin/ai/routes/:capability': { expect: only('super_admin'), params: () => ({ capability: 'speech_to_text' }) },
  'GET /api/v1/admin/ai/embeddings': { expect: only('super_admin') },
  'POST /api/v1/admin/ai/embeddings/reindex': { expect: only('super_admin') },
  'POST /api/v1/admin/ai/embeddings/activate': { expect: only('super_admin') },
  'POST /api/v1/admin/ai/embeddings/discard': { expect: only('super_admin') },

  // Notifications: any signed-in account, own rows only
  'GET /api/v1/notifications': { expect: SIGNED_IN },
  'GET /api/v1/notifications/unread-count': { expect: SIGNED_IN },
  'GET /api/v1/notifications/stream': { expect: SIGNED_IN },
  'GET /api/v1/notifications/preferences': { expect: SIGNED_IN },
  'PUT /api/v1/notifications/preferences': { expect: SIGNED_IN },
  'POST /api/v1/notifications/read-all': { expect: SIGNED_IN },
  'POST /api/v1/notifications/:id/read': { expect: OWN_ROW, params: (f) => ({ id: f.notificationId }) },

  // WhatsApp: the signed webhook is public (its HMAC guard is tested in whatsapp.e2e-spec.ts)
  'POST /api/v1/webhooks/whatsapp': { expect: PUBLIC },
  'POST /api/v1/me/whatsapp/link-code': { expect: STUDENTS },
  'GET /api/v1/me/whatsapp': { expect: STUDENTS },
  'DELETE /api/v1/me/whatsapp': { expect: STUDENTS },
  // Re-pairing SIA's number: admins (the spec binds an enabled stub channel, so no 503)
  'GET /api/v1/admin/whatsapp/status': { expect: ADMINS },
  'POST /api/v1/admin/whatsapp/connect': { expect: ADMINS },
  'GET /api/v1/admin/whatsapp/qr': { expect: ADMINS },
  'POST /api/v1/admin/whatsapp/logout': { expect: ADMINS },

  // Knowledge base: admins
  'POST /api/v1/admin/knowledge/upload-url': { expect: ADMINS },
  'POST /api/v1/admin/knowledge/:id/confirm': { expect: ADMINS, params: knowledge },
  'POST /api/v1/admin/knowledge/:id/upload-url': { expect: ADMINS, params: knowledge },
  'GET /api/v1/admin/knowledge': { expect: ADMINS },
  'GET /api/v1/admin/knowledge/:id': { expect: ADMINS, params: knowledge },
  'PATCH /api/v1/admin/knowledge/:id': { expect: ADMINS, params: knowledge },
  'POST /api/v1/admin/knowledge/:id/publish': { expect: ADMINS, params: knowledge },
  'POST /api/v1/admin/knowledge/:id/unpublish': { expect: ADMINS, params: knowledge },
  'POST /api/v1/admin/knowledge/:id/reingest': { expect: ADMINS, params: knowledge },
  'DELETE /api/v1/admin/knowledge/:id': { expect: ADMINS, fresh: async (f) => ({ id: await f.newKnowledge() }) },
  'POST /api/v1/admin/knowledge/search': { expect: ADMINS },
  'POST /api/v1/admin/knowledge/answer': { expect: ADMINS },

  // The assistant (students, own conversations)
  'POST /api/v1/conversations': { expect: STUDENTS },
  'GET /api/v1/conversations': { expect: STUDENTS },
  'GET /api/v1/conversations/:id/messages': {
    expect: STUDENT_OWNED,
    params: (f) => ({ id: f.conversationId }),
  },
  'POST /api/v1/conversations/:id/messages': { expect: STUDENTS, params: (f) => ({ id: f.conversationId }) },
  'POST /api/v1/conversations/:id/consent': { expect: STUDENTS, params: (f) => ({ id: f.conversationId }) },
  'GET /api/v1/triage/assistant-approvals': { expect: TRIAGE },
  'POST /api/v1/triage/requests/:ref/assistant-approval': { expect: TRIAGE, params: ref },

  // Follow-ups: triage manages; the provider sees its referral's
  'GET /api/v1/triage/requests/:ref/follow-ups': { expect: TRIAGE, params: ref },
  'POST /api/v1/triage/requests/:ref/follow-ups': { expect: TRIAGE, params: ref },
  'DELETE /api/v1/triage/requests/:ref/follow-ups/:id': {
    expect: TRIAGE,
    fresh: async (f) => ({ ref: f.case.ref, id: await f.newFollowUp(f.case) }),
  },
  'GET /api/v1/portal/requests/:ref/follow-ups': { expect: PROVIDER_OWNED, params: ref },
};
