import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

// Other suites create requests in the same database, so every number is checked for this
// run's own category (and providers), never as a global total.
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`;
const CATEGORY = `insights-${RUN}`;
const PROVIDER_A = `Insights, "Quoted" Clinic ${RUN}`;
const PROVIDER_B = `Insights Office ${RUN}`;

describe('SIA Insights (e2e)', () => {
  let t: TestApp;
  let superAdmin: SignedInUser;
  let admin: SignedInUser;
  let officer: SignedInUser;
  let staffA: SignedInUser;
  let providerA: string;
  let providerB: string;
  const q = `categorySlug=${CATEGORY}`;

  beforeAll(async () => {
    t = await createTestApp();
    await t.app.get(CategoriesRepository).createIfMissing({
      slug: CATEGORY,
      label: 'Insights test',
      sensitivity: 'low',
      defaultUrgency: 'medium',
    });
    const providers = t.app.get(ProvidersRepository);
    const make = (name: string) =>
      providers.create({
        name,
        type: 'legal',
        categories: [CATEGORY],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      });
    providerA = (await make(PROVIDER_A)).id;
    providerB = (await make(PROVIDER_B)).id;

    superAdmin = await t.signedIn(['super_admin']);
    admin = await t.signedIn(['admin']);
    officer = await t.signedIn(['rights_officer']);
    staffA = await t.signedIn(['provider'], { providerId: providerA });

    const submit = async (student: SignedInUser, extra: Record<string, unknown> = {}) => {
      const res = await t.http
        .post('/api/v1/requests')
        .set(student.auth)
        .send({ category: CATEGORY, title: 'Insights case', description: 'Private details', ...extra })
        .expect(201);
      return res.body as { ref: string };
    };
    const referToA = async (student: SignedInUser, ref: string) => {
      const proposed = await t.http
        .post(`/api/v1/triage/requests/${ref}/referrals`)
        .set(admin.auth)
        .send({ providerId: providerA })
        .expect(200);
      const referralId = proposed.body.referrals.at(-1).id as string;
      await t.http
        .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
        .set(student.auth)
        .send({ scopes: ['share_summary'] })
        .expect(200);
      return referralId;
    };

    // 1. Triaged, referred to A, accepted and resolved.
    const s1 = await t.signedIn(['student']);
    const r1 = await submit(s1);
    await t.http.post(`/api/v1/triage/requests/${r1.ref}/triage`).set(admin.auth).send({}).expect(200);
    const ref1 = await referToA(s1, r1.ref);
    await t.http.post(`/api/v1/portal/referrals/${ref1}/accept`).set(staffA.auth).expect(200);
    await t.http
      .patch(`/api/v1/portal/requests/${r1.ref}/status`)
      .set(staffA.auth)
      .send({ status: 'resolved' })
      .expect(200);

    // 2. Referred to A (triaged on the way), declined: back to triaged.
    const s2 = await t.signedIn(['student']);
    const r2 = await submit(s2);
    const ref2 = await referToA(s2, r2.ref);
    await t.http
      .post(`/api/v1/portal/referrals/${ref2}/decline`)
      .set(staffA.auth)
      .send({ note: 'Out of scope' })
      .expect(200);

    // 3. Escalated as an emergency.
    const r3 = await submit(await t.signedIn(['student']));
    await t.http
      .post(`/api/v1/triage/requests/${r3.ref}/escalate`)
      .set(admin.auth)
      .send({ note: 'Immediate danger' })
      .expect(200);

    // 4. Withdrawn by the student.
    const s4 = await t.signedIn(['student']);
    const r4 = await submit(s4);
    await t.http.post(`/api/v1/requests/${r4.ref}/withdraw`).set(s4.auth).send({}).expect(200);

    // 5. Sent straight to B from the directory, with consent.
    await submit(await t.signedIn(['student']), {
      providerId: providerB,
      consent: { scopes: ['share_summary'] },
    });
  });

  afterAll(async () => {
    await t.app.close();
  });

  it('counts requests by status and urgency, open vs closed and escalations', async () => {
    const res = await t.http.get(`/api/v1/admin/insights/overview?${q}`).set(superAdmin.auth).expect(200);
    expect(res.body).toMatchObject({
      minCellSize: null,
      filters: { categorySlug: CATEGORY, providerId: null },
      total: 5,
      open: 3,
      closed: 2,
      escalated: 1,
      byStatus: {
        submitted: 0,
        triaged: 1,
        referred: 1,
        in_progress: 0,
        resolved: 1,
        closed: 0,
        withdrawn: 1,
        escalated_emergency: 1,
      },
      byUrgency: { low: 0, medium: 4, high: 0, critical: 1 },
    });
    expect(res.body.byStatus).not.toHaveProperty('draft');
    // Aggregates only: nothing from the cases themselves.
    expect(JSON.stringify(res.body)).not.toMatch(/Private details|Insights case|SIA-\d{4}/);
  });

  it('filters by provider: requests referred to it at least once', async () => {
    const res = await t.http
      .get(`/api/v1/admin/insights/overview?${q}&providerId=${providerA}`)
      .set(superAdmin.auth)
      .expect(200);
    expect(res.body).toMatchObject({ total: 2, byStatus: { resolved: 1, triaged: 1 } });
  });

  it('counts requests per category, in monthly buckets', async () => {
    const res = await t.http
      .get(`/api/v1/admin/insights/requests-by-category?${q}&bucket=month`)
      .set(superAdmin.auth)
      .expect(200);
    expect(res.body.bucket).toBe('month');
    expect(res.body.items).toHaveLength(1);
    const [item] = res.body.items;
    expect(item).toMatchObject({ category: CATEGORY, label: 'Insights test', total: 5 });
    expect(item.buckets.reduce((sum: number, b: { count: number }) => sum + b.count, 0)).toBe(5);
    expect(item.buckets[0].start).toMatch(/^\d{4}-\d{2}-01T00:00:00\.000Z$/);
  });

  it('measures response times from the status history', async () => {
    const res = await t.http.get(`/api/v1/admin/insights/response-times?${q}`).set(superAdmin.auth).expect(200);
    const { metrics } = res.body;
    // Triaged: 1 (explicitly) and 2 (when referred). Referral sent: 1, 2 and 5.
    expect(metrics.submittedToTriaged.count).toBe(2);
    expect(metrics.submittedToFirstReferralSent.count).toBe(3);
    expect(metrics.referralSentToAccepted.count).toBe(1);
    expect(metrics.submittedToResolved.count).toBe(1);
    for (const metric of Object.values(metrics) as { medianMs: number; p90Ms: number }[]) {
      expect(metric.medianMs).toBeGreaterThanOrEqual(0);
      expect(metric.p90Ms).toBeGreaterThanOrEqual(metric.medianMs);
    }
  });

  it('reports referral outcomes by status and by provider', async () => {
    const res = await t.http.get(`/api/v1/admin/insights/referral-outcomes?${q}`).set(superAdmin.auth).expect(200);
    expect(res.body).toMatchObject({
      total: 3,
      byStatus: { accepted: 1, declined: 1, sent: 1, pending_consent: 0, cancelled: 0 },
    });
    const byId = new Map(res.body.byProvider.map((p: { providerId: string }) => [p.providerId, p]));
    expect(byId.get(providerA)).toMatchObject({ name: PROVIDER_A, total: 2, byStatus: { accepted: 1, declined: 1 } });
    expect(byId.get(providerB)).toMatchObject({ name: PROVIDER_B, total: 1, byStatus: { sent: 1 } });

    const onlyB = await t.http
      .get(`/api/v1/admin/insights/referral-outcomes?${q}&providerId=${providerB}`)
      .set(superAdmin.auth)
      .expect(200);
    expect(onlyB.body.total).toBe(1);
  });

  it("shows each provider's active referrals and whether it accepts more", async () => {
    const a = await t.http.get(`/api/v1/admin/insights/providers/load?providerId=${providerA}`).set(admin.auth).expect(200);
    expect(a.body.items).toEqual([
      expect.objectContaining({
        providerId: providerA,
        name: PROVIDER_A,
        acceptingReferrals: true,
        listed: true,
        accepted: 1,
        awaitingResponse: 0,
        active: 1,
      }),
    ]);
    const all = await t.http.get('/api/v1/admin/insights/providers/load').set(admin.auth).expect(200);
    const b = all.body.items.find((p: { providerId: string }) => p.providerId === providerB);
    expect(b).toMatchObject({ awaitingResponse: 1, active: 1 });
  });

  it('hides counts under 3 from everyone but super admins', async () => {
    const res = await t.http.get(`/api/v1/admin/insights/overview?${q}`).set(admin.auth).expect(200);
    expect(res.body).toMatchObject({
      minCellSize: 3,
      total: 5,
      open: 3,
      closed: null,
      escalated: null,
      byStatus: { resolved: null, submitted: 0 },
      byUrgency: { medium: 4, critical: null },
    });
    const times = await t.http.get(`/api/v1/admin/insights/response-times?${q}`).set(officer.auth).expect(200);
    expect(times.body.metrics.submittedToFirstReferralSent.count).toBe(3);
    expect(times.body.metrics.submittedToResolved).toEqual({ count: null, medianMs: null, p90Ms: null });
  });

  it('exports a dataset as CSV, escaped, as a download', async () => {
    const from = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const res = await t.http
      .get(`/api/v1/admin/insights/export.csv?dataset=referral-outcomes&${q}&from=${from}`)
      .set(superAdmin.auth)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers['content-disposition']).toMatch(
      new RegExp(`^attachment; filename="sia-insights-referral-outcomes-${from}-to-\\d{4}-\\d{2}-\\d{2}\\.csv"$`),
    );
    const lines = res.text.replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('provider_id,provider_name,status,count');
    expect(lines).toContain('all,All providers,accepted,1');
    expect(lines).toContain(`${providerA},"Insights, ""Quoted"" Clinic ${RUN}",declined,1`);

    const hidden = await t.http
      .get(`/api/v1/admin/insights/export.csv?dataset=overview&${q}`)
      .set(admin.auth)
      .expect(200);
    expect(hidden.text).toContain('status,resolved,<3');
  });

  it('validates the filters (400)', async () => {
    await t.http.get('/api/v1/admin/insights/overview?from=2026-02-01&to=2026-01-01').set(admin.auth).expect(400);
    await t.http.get('/api/v1/admin/insights/overview?from=2024-01-01&to=2026-01-01').set(admin.auth).expect(400);
    await t.http.get('/api/v1/admin/insights/overview?providerId=nope').set(admin.auth).expect(400);
    await t.http.get('/api/v1/admin/insights/export.csv?dataset=students').set(admin.auth).expect(400);
  });

  it('is closed to students and providers (403)', async () => {
    const student = await t.signedIn(['student']);
    for (const path of ['overview', 'response-times', 'providers/load', 'export.csv?dataset=overview']) {
      await t.http.get(`/api/v1/admin/insights/${path}`).set(student.auth).expect(403);
      await t.http.get(`/api/v1/admin/insights/${path}`).set(staffA.auth).expect(403);
    }
    await t.http.get('/api/v1/admin/insights/overview').expect(401);
  });
});
