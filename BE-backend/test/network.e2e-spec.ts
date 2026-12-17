import { CategoriesRepository } from '../src/network/categories.repository.js';
import { createTestApp, TEST_PASSWORD, type SignedInUser, type TestApp } from './support/test-app.js';

describe('SIA Network (e2e)', () => {
  let t: TestApp;
  let admin: SignedInUser;
  /** A word no other test data contains, so text search only finds this run's providers. */
  const tag = `zq${Date.now().toString(36)}`;

  beforeAll(async () => {
    t = await createTestApp();
    const categories = t.app.get(CategoriesRepository);
    for (const slug of ['mental-health', 'legal', 'housing']) {
      await categories.createIfMissing({ slug, label: slug, sensitivity: 'high', defaultUrgency: 'medium' });
    }
    await categories.createIfMissing({
      slug: 'retired-topic',
      label: 'Retired',
      sensitivity: 'low',
      defaultUrgency: 'low',
      active: false,
    });
    admin = await t.signedIn(['admin']);
  });

  afterAll(async () => {
    await t.app.close();
  });

  const provider = (overrides: Record<string, unknown> = {}) => ({
    name: `${tag} Counselling Centre`,
    type: 'counselling',
    description: 'Confidential support for students',
    categories: ['mental-health'],
    locations: [{ label: 'Main campus', city: 'Buea', region: 'South-West' }],
    contact: { email: 'help@example.edu', phone: '+237670000000' },
    ...overrides,
  });

  async function createProvider(overrides: Record<string, unknown> = {}) {
    const res = await t.http.post('/api/v1/admin/providers').set(admin.auth).send(provider(overrides)).expect(201);
    return res.body as { id: string; name: string };
  }

  async function createVerified(overrides: Record<string, unknown> = {}) {
    const created = await createProvider(overrides);
    await t.http.post(`/api/v1/admin/providers/${created.id}/verify`).set(admin.auth).send({}).expect(200);
    return created;
  }

  const search = (query: Record<string, string>) =>
    t.http.get('/api/v1/providers').query({ q: tag, ...query }).expect(200);

  describe('categories', () => {
    it('lists active categories publicly', async () => {
      const res = await t.http.get('/api/v1/categories').expect(200);
      const slugs = res.body.map((c: { slug: string }) => c.slug);
      expect(slugs).toEqual(expect.arrayContaining(['mental-health', 'legal']));
      expect(slugs).not.toContain('retired-topic');
    });

    it('lets admins create categories, with unique slugs', async () => {
      const slug = `topic-${tag}`;
      await t.http
        .post('/api/v1/admin/categories')
        .set(admin.auth)
        .send({ slug, label: 'New topic', sensitivity: 'critical' })
        .expect(201);
      await t.http.post('/api/v1/admin/categories').set(admin.auth).send({ slug, label: 'Again' }).expect(409);
      await t.http.post('/api/v1/admin/categories').set(admin.auth).send({ slug: 'Not A Slug!', label: 'x' }).expect(400);
    });
  });

  describe('verification workflow', () => {
    it('keeps new providers out of the directory until verified', async () => {
      const created = await createProvider();
      expect((await t.http.get(`/api/v1/admin/providers/${created.id}`).set(admin.auth)).body.verification).toEqual({
        status: 'pending',
      });
      await t.http.get(`/api/v1/providers/${created.id}`).expect(404);

      const verified = await t.http
        .post(`/api/v1/admin/providers/${created.id}/verify`)
        .set(admin.auth)
        .send({ note: 'Checked with the Dean of Students' })
        .expect(200);
      expect(verified.body.verification).toMatchObject({ status: 'verified', by: admin.user.id });

      const listed = await t.http.get(`/api/v1/providers/${created.id}`).expect(200);
      expect(listed.body).toMatchObject({ id: created.id, verifiedAt: expect.any(String) });
      expect(listed.body).not.toHaveProperty('verification');
    });

    it('needs a contact method before verifying', async () => {
      const created = await createProvider({ contact: {} });
      const res = await t.http.post(`/api/v1/admin/providers/${created.id}/verify`).set(admin.auth).send({}).expect(400);
      expect(res.body.message).toMatch(/contact/);
    });

    it('rejecting (with a reason) takes a provider out of the directory', async () => {
      const created = await createVerified();
      await t.http.post(`/api/v1/admin/providers/${created.id}/reject`).set(admin.auth).send({}).expect(400);
      await t.http
        .post(`/api/v1/admin/providers/${created.id}/reject`)
        .set(admin.auth)
        .send({ note: 'Service no longer runs' })
        .expect(200);
      await t.http.get(`/api/v1/providers/${created.id}`).expect(404);
    });

    it('archiving hides a provider everywhere but keeps it for admins', async () => {
      const created = await createVerified();
      await t.http.delete(`/api/v1/admin/providers/${created.id}`).set(admin.auth).expect(204);
      await t.http.get(`/api/v1/providers/${created.id}`).expect(404);
      const active = await t.http.get('/api/v1/admin/providers').query({ q: tag, limit: 50 }).set(admin.auth).expect(200);
      expect(active.body.items.map((p: { id: string }) => p.id)).not.toContain(created.id);
      const archived = await t.http
        .get('/api/v1/admin/providers')
        .query({ q: tag, limit: 50, archived: 'true' })
        .set(admin.auth)
        .expect(200);
      expect(archived.body.items.map((p: { id: string }) => p.id)).toContain(created.id);
    });

    it('refuses unknown and inactive categories', async () => {
      const res = await t.http
        .post('/api/v1/admin/providers')
        .set(admin.auth)
        .send(provider({ categories: ['mental-health', 'no-such-topic', 'retired-topic'] }))
        .expect(400);
      expect(res.body.message).toBe('Unknown or inactive categories: no-such-topic, retired-topic');
    });
  });

  describe('public directory', () => {
    let legal: { id: string };
    let limbe: { id: string };

    beforeAll(async () => {
      legal = await createVerified({
        name: `${tag} Legal Aid Clinic`,
        type: 'legal',
        categories: ['legal'],
        description: 'Free legal advice',
      });
      limbe = await createVerified({
        name: `${tag} Seaside Wellbeing`,
        locations: [{ label: 'Town', city: 'Limbe' }],
      });
      await t.http
        .post(`/api/v1/admin/providers/${limbe.id}/services`)
        .set(admin.auth)
        .send({ name: 'Tenancy disputes desk', categories: ['housing'] })
        .expect(201);
      await createProvider({ name: `${tag} Unverified Legal Office`, categories: ['legal'] });
    });

    it('searches verified providers only, best match first', async () => {
      const res = await search({ q: `${tag} legal` });
      const names = res.body.items.map((p: { name: string }) => p.name);
      expect(names[0]).toBe(`${tag} Legal Aid Clinic`);
      expect(names).not.toContain(`${tag} Unverified Legal Office`);
      expect(res.body).toMatchObject({ page: 1, limit: 20, total: expect.any(Number) });
    });

    it('finds providers through their services', async () => {
      const res = await search({ q: `${tag} tenancy` });
      expect(res.body.items[0].id).toBe(limbe.id);
    });

    it('filters by category (provider or service), type and city', async () => {
      const housing = await search({ category: 'housing' });
      expect(housing.body.items.map((p: { id: string }) => p.id)).toEqual([limbe.id]);

      const byType = await search({ type: 'legal' });
      expect(byType.body.items.map((p: { id: string }) => p.id)).toEqual([legal.id]);

      const byCity = await search({ city: 'limbe' });
      expect(byCity.body.items.map((p: { id: string }) => p.id)).toEqual([limbe.id]);
    });

    it('pages results', async () => {
      const first = await search({ limit: '1', page: '1' });
      const second = await search({ limit: '1', page: '2' });
      expect(first.body.items).toHaveLength(1);
      expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
      expect(first.body.total).toBeGreaterThanOrEqual(2);
    });

    it('hides inactive services and provider internals', async () => {
      const res = await t.http.get(`/api/v1/providers/${limbe.id}`).expect(200);
      expect(res.body.services).toEqual([
        { id: expect.any(String), name: 'Tenancy disputes desk', categories: ['housing'] },
      ]);
      expect(res.body).not.toHaveProperty('active');
      expect(res.body).not.toHaveProperty('archivedAt');
    });

    it('rejects malformed queries (400)', async () => {
      await t.http.get('/api/v1/providers').query({ limit: '500' }).expect(400);
      await t.http.get('/api/v1/providers').query({ type: 'spaceship' }).expect(400);
      await t.http.get('/api/v1/providers/not-an-id').expect(400);
    });
  });

  describe('provider portal', () => {
    let own: { id: string };
    let other: { id: string };
    let staff: SignedInUser;

    beforeAll(async () => {
      own = await createVerified({ name: `${tag} Portal Owner` });
      other = await createVerified({ name: `${tag} Someone Else` });
      staff = await t.signedIn(['provider'], { providerId: own.id });
    });

    it('lets staff edit their own listing and services', async () => {
      const me = await t.http.get('/api/v1/portal/provider').set(staff.auth).expect(200);
      expect(me.body.id).toBe(own.id);

      const updated = await t.http
        .patch('/api/v1/portal/provider')
        .set(staff.auth)
        .send({ acceptingReferrals: false, contact: { email: 'new@example.edu' } })
        .expect(200);
      expect(updated.body).toMatchObject({ acceptingReferrals: false, contact: { email: 'new@example.edu' } });
      expect(updated.body.verification.status).toBe('verified');

      const service = await t.http
        .post('/api/v1/portal/provider/services')
        .set(staff.auth)
        .send({ name: 'Drop-in hours', hours: 'Fri 10:00–12:00' })
        .expect(201);
      await t.http
        .patch(`/api/v1/portal/provider/services/${service.body.id}`)
        .set(staff.auth)
        .send({ active: false })
        .expect(200);
      await t.http.delete(`/api/v1/portal/provider/services/${service.body.id}`).set(staff.auth).expect(204);
      await t.http.delete(`/api/v1/portal/provider/services/${service.body.id}`).set(staff.auth).expect(404);
    });

    it('keeps name, type and categories with admins (400)', async () => {
      await t.http.patch('/api/v1/portal/provider').set(staff.auth).send({ name: 'Renamed' }).expect(400);
      await t.http.patch('/api/v1/portal/provider').set(staff.auth).send({ categories: ['legal'] }).expect(400);
    });

    it("doesn't let staff touch another provider", async () => {
      await t.http.get('/api/v1/admin/providers').set(staff.auth).expect(403);
      await t.http
        .post(`/api/v1/admin/providers/${other.id}/services`)
        .set(staff.auth)
        .send({ name: 'Sneaky service' })
        .expect(403);
    });

    it('is closed to students, and to staff without a provider', async () => {
      const student = await t.signedIn(['student']);
      const officer = await t.signedIn(['rights_officer']);
      await t.http.get('/api/v1/portal/provider').set(student.auth).expect(403);
      await t.http.get('/api/v1/portal/provider').set(officer.auth).expect(403);
      await t.http.post('/api/v1/admin/providers').set(student.auth).send(provider()).expect(403);
    });

    it('closes the portal once the provider is archived', async () => {
      const gone = await createVerified({ name: `${tag} Closing Down` });
      const former = await t.signedIn(['provider'], { providerId: gone.id });
      await t.http.delete(`/api/v1/admin/providers/${gone.id}`).set(admin.auth).expect(204);
      await t.http.get('/api/v1/portal/provider').set(former.auth).expect(404);
    });
  });

  describe('staff accounts and providers', () => {
    it('requires a real, active provider for the provider role', async () => {
      const body = { email: t.uniqueEmail('staff'), password: TEST_PASSWORD, displayName: 'Staff Member', roles: ['provider'] };
      const missing = await t.http.post('/api/v1/admin/users').set(admin.auth).send(body).expect(400);
      expect(missing.body.message).toBe('providerId is required for the provider role');

      await t.http
        .post('/api/v1/admin/users')
        .set(admin.auth)
        .send({ ...body, providerId: '0123456789abcdef01234567' })
        .expect(400);

      const real = await createProvider();
      await t.http.post('/api/v1/admin/users').set(admin.auth).send({ ...body, providerId: real.id }).expect(201);
    });

    it('refuses to move staff to an archived provider', async () => {
      const archived = await createProvider();
      await t.http.delete(`/api/v1/admin/providers/${archived.id}`).set(admin.auth).expect(204);
      const staff = await t.signedIn(['rights_officer']);
      await t.http
        .patch(`/api/v1/admin/users/${staff.user.id}`)
        .set(admin.auth)
        .send({ providerId: archived.id })
        .expect(400);
    });
  });
});
