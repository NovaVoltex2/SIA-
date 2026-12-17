import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

const SENSITIVE = `sensitive-${Date.now().toString(36)}`;
const DESCRIPTION = 'My landlord keeps the deposit and threatens me; I need advice.';

describe('SIA Response (e2e)', () => {
  let t: TestApp;
  let admin: SignedInUser;
  let officer: SignedInUser;
  let providerA: string;
  let providerB: string;
  let closedProvider: string;
  let staffA: SignedInUser;
  let staffB: SignedInUser;

  beforeAll(async () => {
    t = await createTestApp();
    const categories = t.app.get(CategoriesRepository);
    await categories.createIfMissing({ slug: 'housing', label: 'Housing', sensitivity: 'low', defaultUrgency: 'medium' });
    // Own slug: other suites create common categories with other defaults.
    await categories.createIfMissing({ slug: SENSITIVE, label: 'Sensitive', sensitivity: 'high', defaultUrgency: 'high' });

    const providers = t.app.get(ProvidersRepository);
    const verified = { status: 'verified' as const, by: 'test', at: new Date() };
    const make = (name: string, acceptingReferrals = true) =>
      providers.create({
        name,
        type: 'legal',
        categories: ['housing'],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals,
        verification: verified,
      });
    providerA = (await make('Response Test Legal Clinic')).id;
    providerB = (await make('Response Test Housing Office')).id;
    closedProvider = (await make('Response Test Full Office', false)).id;

    admin = await t.signedIn(['admin']);
    officer = await t.signedIn(['rights_officer']);
    staffA = await t.signedIn(['provider'], { providerId: providerA });
    staffB = await t.signedIn(['provider'], { providerId: providerB });
  });

  afterAll(async () => {
    await t.app.close();
  });

  async function submit(student: SignedInUser, extra: Record<string, unknown> = {}) {
    const res = await t.http
      .post('/api/v1/requests')
      .set(student.auth)
      .send({ category: 'housing', title: 'Deposit not returned', description: DESCRIPTION, ...extra })
      .expect(201);
    return res.body as { ref: string; status: string; referrals: { id: string; status: string }[] };
  }

  /** Triage proposes `providerId`, then the student consents with `scopes`. Returns the referral id. */
  async function referWithConsent(student: SignedInUser, ref: string, providerId: string, scopes = ['share_summary']) {
    const proposed = await t.http
      .post(`/api/v1/triage/requests/${ref}/referrals`)
      .set(admin.auth)
      .send({ providerId })
      .expect(200);
    const referralId = proposed.body.referrals.at(-1).id as string;
    await t.http
      .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
      .set(student.auth)
      .send({ scopes })
      .expect(200);
    return referralId;
  }

  describe('submitting', () => {
    it('creates a request with a reference, and stores the description encrypted', async () => {
      const student = await t.signedIn(['student']);
      const created = await submit(student);
      expect(created.ref).toMatch(/^SIA-\d{4}-\d{6}$/);
      expect(created).toMatchObject({ status: 'submitted', description: DESCRIPTION, urgency: 'medium' });

      const raw = await t.app
        .get<Connection>(getConnectionToken())
        .collection('assistance_requests')
        .findOne({ ref: created.ref });
      expect(raw?.descriptionEnc).toMatch(/^v1:/);
      expect(JSON.stringify(raw)).not.toContain('landlord');
    });

    it("never files a sensitive topic below its category's urgency", async () => {
      const student = await t.signedIn(['student']);
      const created = await submit(student, { category: SENSITIVE, urgency: 'low' });
      expect(created).toMatchObject({ urgency: 'high' });
    });

    it('refuses unknown categories and providers that are not taking referrals (400)', async () => {
      const student = await t.signedIn(['student']);
      await t.http
        .post('/api/v1/requests')
        .set(student.auth)
        .send({ category: 'no-such-topic', title: 'x', description: 'y' })
        .expect(400);
      const res = await t.http
        .post('/api/v1/requests')
        .set(student.auth)
        .send({ category: 'housing', title: 'x', description: 'y', providerId: closedProvider })
        .expect(400);
      expect(res.body.message).toMatch(/not taking new referrals/);
    });

    it('keeps requests private to their student (404), and the route to students (403)', async () => {
      const owner = await t.signedIn(['student']);
      const other = await t.signedIn(['student']);
      const { ref } = await submit(owner);
      await t.http.get(`/api/v1/requests/${ref}`).set(other.auth).expect(404);
      const mine = await t.http.get('/api/v1/requests').set(other.auth).expect(200);
      expect(mine.body.items.map((r: { ref: string }) => r.ref)).not.toContain(ref);
      await t.http.get(`/api/v1/requests/${ref}`).set(staffA.auth).expect(403);
      await t.http.post('/api/v1/requests').set(admin.auth).send({}).expect(403);
    });

    it('sends straight to a provider chosen in the directory, with consent', async () => {
      const student = await t.signedIn(['student']);
      const created = await submit(student, { providerId: providerA, consent: { scopes: ['share_summary'] } });
      expect(created.status).toBe('referred');
      expect(created.referrals).toEqual([expect.objectContaining({ status: 'sent' })]);
    });
  });

  describe('consent before sharing', () => {
    it('hides a proposed referral from the provider until the student consents', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const proposed = await t.http
        .post(`/api/v1/triage/requests/${ref}/referrals`)
        .set(admin.auth)
        .send({ providerId: providerA, note: 'Legal clinic handles deposits' })
        .expect(200);
      expect(proposed.body.status).toBe('triaged');
      const referralId = proposed.body.referrals[0].id;

      await t.http.get(`/api/v1/portal/referrals/${referralId}`).set(staffA.auth).expect(404);
      const list = await t.http.get('/api/v1/portal/referrals').set(staffA.auth).expect(200);
      expect(list.body.items.map((r: { id: string }) => r.id)).not.toContain(referralId);

      const mine = await t.http.get(`/api/v1/requests/${ref}`).set(student.auth).expect(200);
      expect(mine.body.referrals[0]).toMatchObject({
        needsConsent: true,
        provider: { id: providerA, name: 'Response Test Legal Clinic' },
      });

      await t.http
        .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
        .set(student.auth)
        .send({ scopes: ['share_contact'] })
        .expect(400);

      const consented = await t.http
        .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
        .set(student.auth)
        .send({ scopes: ['share_summary'] })
        .expect(200);
      expect(consented.body.status).toBe('referred');

      const seen = await t.http.get(`/api/v1/portal/referrals/${referralId}`).set(staffA.auth).expect(200);
      expect(seen.body.request).toMatchObject({ ref, description: DESCRIPTION });
      // No share_contact: the provider doesn't learn who the student is.
      expect(seen.body.request).not.toHaveProperty('student');
    });

    it("shares the student's name and email only with share_contact", async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA, ['share_summary', 'share_contact']);
      const seen = await t.http.get(`/api/v1/portal/referrals/${referralId}`).set(staffA.auth).expect(200);
      expect(seen.body.request.student).toEqual({ displayName: student.user.displayName, email: student.email });
    });

    it('allows one active referral per request (409)', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      await t.http.post(`/api/v1/triage/requests/${ref}/referrals`).set(admin.auth).send({ providerId: providerA }).expect(200);
      await t.http.post(`/api/v1/triage/requests/${ref}/referrals`).set(admin.auth).send({ providerId: providerB }).expect(409);
    });

    it('declining consent cancels the proposal', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const proposed = await t.http
        .post(`/api/v1/triage/requests/${ref}/referrals`)
        .set(admin.auth)
        .send({ providerId: providerA })
        .expect(200);
      const referralId = proposed.body.referrals[0].id;
      const res = await t.http
        .post(`/api/v1/requests/${ref}/referrals/${referralId}/decline-consent`)
        .set(student.auth)
        .expect(200);
      expect(res.body.status).toBe('triaged');
      expect(res.body.referrals[0].status).toBe('cancelled');
    });

    it('revoking consent takes the case away from the provider', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA);
      await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staffA.auth).expect(200);

      const before = await t.http.get(`/api/v1/requests/${ref}`).set(student.auth).expect(200);
      const consentId = before.body.referrals[0].consent.id;
      const after = await t.http.post(`/api/v1/requests/${ref}/consents/${consentId}/revoke`).set(student.auth).expect(200);
      expect(after.body.status).toBe('triaged');
      expect(after.body.referrals[0]).toMatchObject({ status: 'cancelled', consent: { revokedAt: expect.any(String) } });

      const seen = await t.http.get(`/api/v1/portal/referrals/${referralId}`).set(staffA.auth).expect(200);
      expect(seen.body.request).toEqual({ ref });
      await t.http.post(`/api/v1/requests/${ref}/consents/${consentId}/revoke`).set(student.auth).expect(409);
    });
  });

  describe('a case from referral to closure', () => {
    it('runs through questions, acceptance, notes, resolution and closure', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA);

      // The provider asks a question; the student's answer puts it back in their queue.
      const asked = await t.http
        .post(`/api/v1/portal/referrals/${referralId}/request-info`)
        .set(staffA.auth)
        .send({ message: 'Do you have the tenancy agreement?' })
        .expect(200);
      expect(asked.body.status).toBe('info_requested');
      await t.http
        .post(`/api/v1/requests/${ref}/referrals/${referralId}/messages`)
        .set(student.auth)
        .send({ body: 'Yes, signed in September.' })
        .expect(201);
      const thread = await t.http.get(`/api/v1/portal/referrals/${referralId}/messages`).set(staffA.auth).expect(200);
      expect(thread.body.map((m: { from: string; body: string }) => [m.from, m.body])).toEqual([
        ['provider', 'Do you have the tenancy agreement?'],
        ['student', 'Yes, signed in September.'],
      ]);
      expect((await t.http.get(`/api/v1/portal/referrals/${referralId}`).set(staffA.auth)).body.status).toBe('sent');

      // Notes need an accepted referral.
      await t.http.post(`/api/v1/portal/requests/${ref}/notes`).set(staffA.auth).send({ body: 'Too early' }).expect(409);
      await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staffA.auth).expect(200);
      expect((await t.http.get(`/api/v1/requests/${ref}`).set(student.auth)).body.status).toBe('in_progress');

      await t.http
        .post(`/api/v1/portal/requests/${ref}/notes`)
        .set(staffA.auth)
        .send({ type: 'intervention', body: 'Wrote to the landlord.' })
        .expect(201);
      const raw = await t.app.get<Connection>(getConnectionToken()).collection('case_notes').findOne({});
      expect(raw?.bodyEnc).toMatch(/^v1:/);

      // Who reads notes: the provider and rights officers; not admins, not other providers.
      const own = await t.http.get(`/api/v1/portal/requests/${ref}/notes`).set(staffA.auth).expect(200);
      expect(own.body).toEqual([expect.objectContaining({ type: 'intervention', body: 'Wrote to the landlord.' })]);
      await t.http.get(`/api/v1/portal/requests/${ref}/notes`).set(staffB.auth).expect(404);
      await t.http.get(`/api/v1/triage/requests/${ref}/notes`).set(admin.auth).expect(403);
      const all = await t.http.get(`/api/v1/triage/requests/${ref}/notes`).set(officer.auth).expect(200);
      expect(all.body[0]).toMatchObject({ body: 'Wrote to the landlord.', provider: { id: providerA } });

      // Resolved by the provider, closed by the student.
      await t.http.post(`/api/v1/requests/${ref}/close`).set(student.auth).send({}).expect(409);
      await t.http.patch(`/api/v1/portal/requests/${ref}/status`).set(staffA.auth).send({ status: 'resolved' }).expect(200);
      const closed = await t.http.post(`/api/v1/requests/${ref}/close`).set(student.auth).send({ note: 'Got my deposit' }).expect(200);
      expect(closed.body.status).toBe('closed');
      expect(closed.body.referrals[0].status).toBe('closed');
      expect(closed.body.history.map((h: { status: string }) => h.status)).toEqual([
        'submitted',
        'triaged',
        'referred',
        'in_progress',
        'resolved',
        'closed',
      ]);

      // The provider keeps read access to a case it closed, but can't change it.
      await t.http.get(`/api/v1/portal/requests/${ref}/notes`).set(staffA.auth).expect(200);
      await t.http.post(`/api/v1/portal/requests/${ref}/notes`).set(staffA.auth).send({ body: 'Late' }).expect(404);
      await t.http.post(`/api/v1/requests/${ref}/withdraw`).set(student.auth).send({}).expect(409);
    });

    it("doesn't let another provider act on a referral (404)", async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA);
      await t.http.get(`/api/v1/portal/referrals/${referralId}`).set(staffB.auth).expect(404);
      await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staffB.auth).expect(404);
      await t.http.get('/api/v1/portal/referrals').set(student.auth).expect(403);
    });

    it('declining sends the request back to triage and hides the case', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA);
      await t.http.post(`/api/v1/portal/referrals/${referralId}/decline`).set(staffA.auth).send({}).expect(400);
      const declined = await t.http
        .post(`/api/v1/portal/referrals/${referralId}/decline`)
        .set(staffA.auth)
        .send({ note: 'Outside our scope' })
        .expect(200);
      expect(declined.body).toEqual(expect.objectContaining({ status: 'declined', request: { ref } }));
      expect((await t.http.get(`/api/v1/triage/requests/${ref}`).set(admin.auth)).body.status).toBe('triaged');
    });

    it('redirecting needs the student to consent again for the new provider', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA);
      await t.http
        .post(`/api/v1/portal/referrals/${referralId}/redirect`)
        .set(staffA.auth)
        .send({ providerId: providerA, note: 'Same' })
        .expect(400);
      await t.http
        .post(`/api/v1/portal/referrals/${referralId}/redirect`)
        .set(staffA.auth)
        .send({ providerId: providerB, note: 'The housing office handles this' })
        .expect(200);

      const mine = await t.http.get(`/api/v1/requests/${ref}`).set(student.auth).expect(200);
      expect(mine.body.status).toBe('triaged');
      const [first, second] = mine.body.referrals;
      expect(first.status).toBe('redirected');
      expect(second).toMatchObject({ status: 'pending_consent', needsConsent: true, provider: { id: providerB } });
      await t.http.get(`/api/v1/portal/referrals/${second.id}`).set(staffB.auth).expect(404);

      await t.http
        .post(`/api/v1/requests/${ref}/referrals/${second.id}/consent`)
        .set(student.auth)
        .send({ scopes: ['share_summary'] })
        .expect(200);
      const seen = await t.http.get(`/api/v1/portal/referrals/${second.id}`).set(staffB.auth).expect(200);
      expect(seen.body).toMatchObject({ fromProvider: { id: providerA }, request: { ref } });
    });
  });

  describe('triage', () => {
    it('triages, reclassifies and escalates', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const triaged = await t.http
        .post(`/api/v1/triage/requests/${ref}/triage`)
        .set(officer.auth)
        .send({ category: SENSITIVE, urgency: 'high', note: 'Student sounds distressed' })
        .expect(200);
      expect(triaged.body).toMatchObject({
        status: 'triaged',
        category: SENSITIVE,
        urgency: 'high',
        student: { id: student.user.id, email: student.email },
      });

      const escalated = await t.http
        .post(`/api/v1/triage/requests/${ref}/escalate`)
        .set(admin.auth)
        .send({ note: 'Mentions immediate danger' })
        .expect(200);
      expect(escalated.body).toMatchObject({ status: 'escalated_emergency', urgency: 'critical', escalatedAt: expect.any(String) });

      const queue = await t.http.get('/api/v1/triage/requests').query({ status: 'escalated_emergency' }).set(admin.auth).expect(200);
      expect(queue.body.items.map((r: { ref: string }) => r.ref)).toContain(ref);
    });

    it('is closed to students and provider staff (403)', async () => {
      const student = await t.signedIn(['student']);
      await t.http.get('/api/v1/triage/requests').set(student.auth).expect(403);
      await t.http.get('/api/v1/triage/requests').set(staffA.auth).expect(403);
    });

    it('withdrawing ends the active referral and revokes consent', async () => {
      const student = await t.signedIn(['student']);
      const { ref } = await submit(student);
      const referralId = await referWithConsent(student, ref, providerA);
      const withdrawn = await t.http.post(`/api/v1/requests/${ref}/withdraw`).set(student.auth).send({}).expect(200);
      expect(withdrawn.body.status).toBe('withdrawn');
      expect(withdrawn.body.referrals[0]).toMatchObject({ status: 'cancelled', consent: { revokedAt: expect.any(String) } });
      await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staffA.auth).expect(409);
    });

    it('rejects malformed references (400)', async () => {
      await t.http.get('/api/v1/triage/requests/not-a-ref').set(admin.auth).expect(400);
    });
  });
});
