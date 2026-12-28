import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { AttachmentsRepository } from '../src/files/attachments.repository.js';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { NotificationsRepository } from '../src/notifications/notifications.repository.js';
import { WhatsAppChannel } from '../src/whatsapp/whatsapp.channel.js';
import {
  MATRIX,
  PRINCIPALS,
  type CaseFixture,
  type Fixture,
  type MatrixRow,
  type Outcome,
  type Params,
  type Principal,
} from './authz-matrix.table.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

// Invite emails build their link from WEB_APP_URL (unset: 503); set before the config loads.
vi.hoisted(() => {
  process.env.WEB_APP_URL ??= 'http://localhost:5173';
});

/**
 * An enabled WhatsApp channel that never leaves the process, so the admin re-pair routes run
 * their handlers (a disabled channel answers 503, which the matrix treats as a failure).
 */
const whatsAppStub = {
  provider: 'matrix-stub',
  enabled: true,
  sendText: async () => ({ id: 'matrix', timestamp: new Date() }),
  sendMedia: async () => ({ id: 'matrix', timestamp: new Date() }),
  markRead: async () => undefined,
  setTyping: async () => undefined,
  sessionStatus: async () => ({ connected: true, loggedIn: true }),
  connect: async () => undefined,
  pairingQr: async () => ({ image: 'data:image/png;base64,AA==' }),
  logout: async () => undefined,
};

/**
 * Every route × every kind of caller, against the expectations in `authz-matrix.table.ts`.
 * Routes come from the running app's Express router, so a new route fails "is in the matrix"
 * until it gets a row.
 */

interface Route {
  method: string;
  path: string;
  key: string;
}

/** Every route registered on the Express app (Nest's controllers, probes and Swagger's pages). */
function discoverRoutes(t: TestApp): Route[] {
  const express = t.app.getHttpAdapter().getInstance() as {
    router?: { stack: unknown[] };
    _router?: { stack: unknown[] };
  };
  const stack = (express.router ?? express._router)!.stack as {
    route?: { path: unknown; methods: Record<string, boolean> };
  }[];
  const routes: Route[] = [];
  for (const layer of stack) {
    if (!layer.route || typeof layer.route.path !== 'string') continue;
    const methods = Object.keys(layer.route.methods).filter((m) => layer.route!.methods[m]);
    // `app.all()` catch-alls Nest adds for versioning/prefix fallbacks (every HTTP verb at once):
    // they only answer 404 and aren't endpoints.
    if (methods.length > 10) continue;
    for (const method of methods) {
      const upper = method.toUpperCase();
      routes.push({ method: upper, path: layer.route.path, key: `${upper} ${layer.route.path}` });
    }
  }
  return routes;
}

function outcomeOf(status: number): Outcome | 'error' {
  if (status === 401 || status === 403 || status === 404) return status;
  if (status >= 500) return 'error';
  return 'pass';
}

describe('Authorization matrix (e2e)', () => {
  let t: TestApp;
  let baseUrl: string;
  let routes: Route[];
  const callers = {} as Record<Exclude<Principal, 'anonymous'>, SignedInUser>;
  let fixture: Fixture;

  beforeAll(async () => {
    t = await createTestApp({
      override: (builder) => builder.overrideProvider(WhatsAppChannel).useValue(whatsAppStub),
    });
    await t.app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}`;
    routes = discoverRoutes(t);

    const suffix = Date.now().toString(36);
    const categorySlug = `authz-matrix-${suffix}`;
    await t.app
      .get(CategoriesRepository)
      .createIfMissing({ slug: categorySlug, label: 'Authz matrix', sensitivity: 'low', defaultUrgency: 'medium' });

    const providers = t.app.get(ProvidersRepository);
    const makeProvider = async (name: string) => {
      const p = await providers.create({
        name,
        type: 'legal',
        categories: [categorySlug],
        locations: [],
        contact: { email: 'matrix@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      });
      const withService = await providers.addService(p.id, { name: 'Matrix service', categories: [], active: true });
      return { id: p.id, serviceId: withService!.services.at(-1)!.id };
    };
    const main = await makeProvider(`Authz Matrix Clinic ${suffix}`);
    const other = await makeProvider(`Authz Matrix Other ${suffix}`);

    const [student, otherStudent, provider, otherProvider, rightsOfficer, admin, superAdmin, target] =
      await Promise.all([
        t.signedIn(['student'], { student: { institution: 'all' } }),
        t.signedIn(['student'], { student: { institution: 'all' } }),
        t.signedIn(['provider'], { providerId: main.id }),
        t.signedIn(['provider'], { providerId: other.id }),
        t.signedIn(['rights_officer']),
        t.signedIn(['admin']),
        t.signedIn(['super_admin']),
        t.signedIn(['provider'], { providerId: other.id }),
      ]);
    Object.assign(callers, {
      student,
      other_student: otherStudent,
      provider,
      other_provider: otherProvider,
      rights_officer: rightsOfficer,
      admin,
      super_admin: superAdmin,
    });

    const call = async <T,>(method: string, path: string, who: SignedInUser, body?: unknown): Promise<T> => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { ...who.auth, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) throw new Error(`fixture: ${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
      return json as T;
    };

    const attachments = t.app.get(AttachmentsRepository);
    const newAttachment = async (c: CaseFixture) => {
      const created = await call<{ attachment: { id: string } }>(
        'POST',
        `/api/v1/requests/${c.ref}/attachments/upload-url`,
        student,
        { filename: 'matrix.pdf', contentType: 'application/pdf', size: 10 },
      );
      // The upload itself isn't the point here: mark it ready as confirm would.
      await attachments.transition(created.attachment.id, ['pending'], 'ready', { readyAt: new Date() });
      return created.attachment.id;
    };
    const newFollowUp = async (c: CaseFixture) =>
      (
        await call<{ id: string }>('POST', `/api/v1/triage/requests/${c.ref}/follow-ups`, admin, {
          dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
          audience: 'student',
        })
      ).id;
    /** A request sent straight to the main provider with every consent scope. */
    const newCase = async (): Promise<CaseFixture> => {
      const created = await call<{ ref: string; referrals: { id: string; consent: { id: string } }[] }>(
        'POST',
        '/api/v1/requests',
        student,
        {
          category: categorySlug,
          title: 'Authz matrix case',
          description: 'Synthetic case for the authorization matrix.',
          providerId: main.id,
          consent: { scopes: ['share_summary', 'share_contact', 'share_documents'] },
        },
      );
      const c: CaseFixture = {
        ref: created.ref,
        referralId: created.referrals[0].id,
        consentId: created.referrals[0].consent.id,
        attachmentId: '',
        followUpId: '',
      };
      return c;
    };
    const newKnowledge = async () =>
      (
        await call<{ document: { id: string } }>('POST', '/api/v1/admin/knowledge/upload-url', admin, {
          title: 'Authz matrix doc',
          source: 'test',
          institution: 'all',
          language: 'en',
          filename: 'matrix.pdf',
          contentType: 'application/pdf',
          size: 10,
        })
      ).document.id;

    const newInvite = async () =>
      (
        await call<{ id: string }>('POST', '/api/v1/admin/invites', admin, {
          email: `authz-matrix-${randomUUID().slice(0, 8)}@example.com`,
          roles: ['rights_officer'],
        })
      ).id;

    const mainCase = await newCase();
    mainCase.attachmentId = await newAttachment(mainCase);
    mainCase.followUpId = await newFollowUp(mainCase);
    const conversation = await call<{ id: string }>('POST', '/api/v1/conversations', student, {});
    const [notification] = await t.app.get(NotificationsRepository).insertMany([
      {
        userId: student.user.id,
        channel: 'in_app',
        templateKey: 'referral.accepted',
        data: { ref: mainCase.ref },
        priority: 'normal',
        status: 'sent',
        sentAt: new Date(),
      },
    ]);

    fixture = {
      case: mainCase,
      categorySlug,
      providerId: main.id,
      serviceId: main.serviceId,
      conversationId: conversation.id,
      notificationId: notification.id,
      knowledgeId: await newKnowledge(),
      userId: target.user.id,
      newCase,
      newAttachment,
      newFollowUp,
      newKnowledge,
      newInvite,
      newProvider: () => makeProvider(`Authz Matrix Spare ${randomUUID().slice(0, 8)}`),
      newServiceOnProvider: async () =>
        (await providers.addService(main.id, { name: 'Matrix spare service', categories: [], active: true }))!
          .services.at(-1)!.id,
    };
  }, 60_000);

  afterAll(async () => {
    await t?.app.close();
  });

  it('finds the routes (discovery works)', () => {
    expect(routes.length).toBeGreaterThan(100);
    expect(routes.map((r) => r.key)).toContain('GET /api/v1/requests/:ref');
    expect(routes.map((r) => r.key)).toContain('POST /api/v1/webhooks/whatsapp');
  });

  it('has a matrix row for every route (a new route needs a row in test/authz-matrix.table.ts)', () => {
    const missing = routes.map((r) => r.key).filter((key) => !(key in MATRIX));
    expect(missing, `Routes missing from the authorization matrix: add them to test/authz-matrix.table.ts`).toEqual(
      [],
    );
  });

  it('has no rows for routes that no longer exist', () => {
    const known = new Set(routes.map((r) => r.key));
    expect(Object.keys(MATRIX).filter((key) => !known.has(key)), 'Stale rows in the authorization matrix').toEqual(
      [],
    );
  });

  it('gives every caller the expected outcome on every route', async () => {
    const failures: string[] = [];
    const log: string[] = [];
    for (const route of routes) {
      const row: MatrixRow | undefined = MATRIX[route.key];
      if (!row) continue; // reported by the test above
      const names = [...route.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
      if (names.length && !row.params && !row.fresh) {
        failures.push(`${route.key}: the row needs params or fresh for ${names.join(', ')}`);
        continue;
      }
      // Owners last: a passing call may change the record, others first see it untouched.
      const order = [...PRINCIPALS].sort((a, b) => Number(row.expect[a] === 'pass') - Number(row.expect[b] === 'pass'));
      for (const principal of order) {
        const params: Params = row.fresh ? await row.fresh(fixture) : (row.params?.(fixture) ?? {});
        const path = route.path.replace(/:(\w+)/g, (_, name: string) => {
          const value = params[name];
          if (!value) throw new Error(`${route.key}: no value for :${name}`);
          return encodeURIComponent(value);
        });
        const hasBody = ['POST', 'PUT', 'PATCH'].includes(route.method);
        const res = await fetch(`${baseUrl}${path}`, {
          method: route.method,
          headers: {
            ...(principal === 'anonymous' ? {} : callers[principal].auth),
            ...(hasBody && { 'content-type': 'application/json' }),
          },
          body: hasBody ? JSON.stringify(row.body ? row.body(fixture) : []) : undefined,
        });
        // Streams (SSE) stay open: the status is all we need.
        await res.body?.cancel();
        if (process.env.AUTHZ_MATRIX_LOG) log.push(`${res.status} ${route.key} ${principal}`);
        const got = outcomeOf(res.status);
        const want = row.expect[principal];
        if (got !== want) failures.push(`${route.key} as ${principal}: expected ${want}, got ${res.status}`);
      }
    }
    if (process.env.AUTHZ_MATRIX_LOG) (await import('node:fs')).writeFileSync(process.env.AUTHZ_MATRIX_LOG, log.join('\n'));
    expect(failures).toEqual([]);
  }, 120_000);
});
