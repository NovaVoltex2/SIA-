import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AuditService } from '../src/audit/audit.service.js';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { createTestApp, TEST_PASSWORD, type SignedInUser, type TestApp } from './support/test-app.js';

const WORD = `audit${Date.now().toString(36)}`;
const DESCRIPTION = `The ${WORD} landlord keeps my deposit and threatens me.`;
const TITLE = `Deposit ${WORD}`;
const NOTE = `Called the ${WORD} student back; very distressed.`;

interface Entry {
  id: string;
  action: string;
  outcome: string;
  actorId: string | null;
  actorRoles: string[];
  resourceType?: string;
  resourceId?: string;
  caseRef?: string;
  ip?: string;
  requestId?: string;
  meta?: Record<string, unknown>;
}

describe('Audit (e2e)', () => {
  let t: TestApp;
  let superAdmin: SignedInUser;
  let admin: SignedInUser;
  let providerId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await t.app
      .get(CategoriesRepository)
      .createIfMissing({ slug: 'housing', label: 'Housing', sensitivity: 'low', defaultUrgency: 'medium' });
    providerId = (
      await t.app.get(ProvidersRepository).create({
        name: 'Audit Test Legal Clinic',
        type: 'legal',
        categories: ['housing'],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      })
    ).id;
    superAdmin = await t.signedIn(['super_admin']);
    admin = await t.signedIn(['admin']);
  });

  afterAll(async () => {
    await t.app.close();
  });

  /** Entries are written after the response; flush, then read them through the query API. */
  async function auditLogs(query: Record<string, string>): Promise<Entry[]> {
    await t.app.get(AuditService).flush();
    const res = await t.http.get('/api/v1/admin/audit-logs').query(query).set(superAdmin.auth).expect(200);
    return res.body.items as Entry[];
  }

  async function submit(student: SignedInUser) {
    const res = await t.http
      .post('/api/v1/requests')
      .set(student.auth)
      .send({ category: 'housing', title: TITLE, description: DESCRIPTION })
      .expect(201);
    return res.body.ref as string;
  }

  it('records sign-ins, and failed sign-ins without the attempted address', async () => {
    const student = await t.signedIn(['student']);
    const signIns = await auditLogs({ actorId: student.user.id, action: 'auth.signed_in' });
    expect(signIns).toHaveLength(1);
    expect(signIns[0]).toMatchObject({
      outcome: 'success',
      actorRoles: ['student'],
      resourceType: 'session',
      meta: { method: 'password' },
    });
    expect(signIns[0].ip).toBeTruthy();
    expect(signIns[0].requestId).toBeTruthy();

    const failed = await t.http
      .post('/api/v1/auth/sign-in')
      .set('x-request-id', `${WORD}-failed-sign-in`)
      .send({ email: student.email, password: `${TEST_PASSWORD} wrong` })
      .expect(401);
    expect(failed.headers['x-request-id']).toBe(`${WORD}-failed-sign-in`);
    const failures = await auditLogs({ action: 'auth.sign_in_failed', limit: '200' });
    const mine = failures.find((entry) => entry.requestId === `${WORD}-failed-sign-in`);
    expect(mine).toMatchObject({ outcome: 'failure', actorId: null });
    expect(JSON.stringify(mine)).not.toContain(student.email);
  });

  it("audits every view of a case, including another student's 404", async () => {
    const owner = await t.signedIn(['student']);
    const other = await t.signedIn(['student']);
    const ref = await submit(owner);

    await t.http.get(`/api/v1/requests/${ref}`).set(owner.auth).set('x-request-id', `${WORD}-view`).expect(200);
    await t.http.get(`/api/v1/requests/${ref}`).set(other.auth).expect(404);
    await t.http.get(`/api/v1/triage/requests/${ref}`).set(admin.auth).expect(200);

    const views = await auditLogs({ caseRef: ref, action: 'request.viewed' });
    expect(views.map((entry) => [entry.actorId, entry.outcome])).toEqual([
      [admin.user.id, 'success'],
      [other.user.id, 'not_found'],
      [owner.user.id, 'success'],
    ]);
    expect(views[2]).toMatchObject({
      resourceType: 'assistance_request',
      resourceId: ref,
      actorRoles: ['student'],
      requestId: `${WORD}-view`,
    });
  });

  it('audits status transitions, consent and case notes, and never stores case content', async () => {
    const student = await t.signedIn(['student']);
    const staff = await t.signedIn(['provider'], { providerId });
    const ref = await submit(student);

    await t.http.post(`/api/v1/triage/requests/${ref}/triage`).set(admin.auth).send({ note: NOTE }).expect(200);
    const proposed = await t.http
      .post(`/api/v1/triage/requests/${ref}/referrals`)
      .set(admin.auth)
      .send({ providerId, note: NOTE })
      .expect(200);
    const referralId = proposed.body.referrals.at(-1).id as string;
    await t.http
      .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
      .set(student.auth)
      .send({ scopes: ['share_summary'] })
      .expect(200);
    await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staff.auth).expect(200);
    await t.http
      .post(`/api/v1/portal/requests/${ref}/notes`)
      .set(staff.auth)
      .send({ type: 'note', body: NOTE })
      .expect(201);

    const trail = await auditLogs({ caseRef: ref, limit: '200' });
    const actions = trail.map((entry) => entry.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'request.submitted',
        'request.status_changed',
        'referral.consent_needed',
        'consent.granted',
        'referral.status_changed',
        'referral.sent',
        'referral.accepted',
        'case_note.created',
      ]),
    );

    const moves = trail
      .filter((entry) => entry.action === 'request.status_changed')
      .map((entry) => [entry.meta?.from, entry.meta?.to])
      .reverse();
    expect(moves).toEqual([
      ['submitted', 'triaged'],
      ['triaged', 'referred'],
      ['referred', 'in_progress'],
    ]);
    const triaged = trail.find((entry) => entry.action === 'request.status_changed' && entry.meta?.to === 'triaged');
    expect(triaged).toMatchObject({ actorId: admin.user.id, actorRoles: ['admin'], resourceId: ref });
    const referralMoves = trail.filter((entry) => entry.action === 'referral.status_changed');
    expect(referralMoves.every((entry) => entry.resourceId === referralId && entry.caseRef === ref)).toBe(true);
    expect(trail.find((entry) => entry.action === 'case_note.created')).toMatchObject({
      actorId: staff.user.id,
      resourceType: 'case_note',
    });

    // Nothing the student or staff wrote reaches the audit collection.
    const raw = await t.app
      .get<Connection>(getConnectionToken())
      .collection('audit_logs')
      .find({ caseRef: ref })
      .toArray();
    expect(raw.length).toBe(trail.length);
    expect(JSON.stringify(raw)).not.toContain(WORD);
  });

  it('audits admin account changes with field names, not values', async () => {
    const target = await t.signedIn(['provider'], { providerId });
    await t.http
      .patch(`/api/v1/admin/users/${target.user.id}`)
      .set(admin.auth)
      .send({ roles: ['rights_officer'], displayName: `Renamed ${WORD}` })
      .expect(200);
    const [changed] = await auditLogs({ resourceType: 'user', resourceId: target.user.id, action: 'user.role_changed' });
    expect(changed).toMatchObject({
      actorId: admin.user.id,
      outcome: 'success',
      meta: { fields: ['displayName', 'roles'], roles: ['rights_officer'] },
    });
    expect(JSON.stringify(changed)).not.toContain(WORD);
  });

  it('is for super_admins only (403 for admins and others, and the denial is audited)', async () => {
    const student = await t.signedIn(['student']);
    const officer = await t.signedIn(['rights_officer']);
    await t.http.get('/api/v1/admin/audit-logs').set(admin.auth).expect(403);
    await t.http.get('/api/v1/admin/audit-logs').set(student.auth).expect(403);
    await t.http.get('/api/v1/admin/audit-logs').set(officer.auth).expect(403);
    await t.http.get('/api/v1/admin/audit-logs').expect(401);

    const denials = await auditLogs({ actorId: student.user.id, action: 'access.denied' });
    expect(denials[0]).toMatchObject({
      outcome: 'denied',
      meta: { policy: 'AuditPolicy', ability: 'read', handler: 'AuditController.list' },
    });
  });

  it('filters by time and pages newest first', async () => {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    for (let i = 0; i < 3; i++) {
      await t.http.get(`/api/v1/requests/${ref}`).set(student.auth).expect(200);
    }
    const all = await auditLogs({ caseRef: ref, action: 'request.viewed' });
    expect(all).toHaveLength(3);

    const first = await t.http
      .get('/api/v1/admin/audit-logs')
      .query({ caseRef: ref, action: 'request.viewed', limit: 2 })
      .set(superAdmin.auth)
      .expect(200);
    expect(first.body.items.map((entry: Entry) => entry.id)).toEqual(all.slice(0, 2).map((entry) => entry.id));
    const second = await t.http
      .get('/api/v1/admin/audit-logs')
      .query({ caseRef: ref, action: 'request.viewed', limit: 2, cursor: first.body.nextCursor })
      .set(superAdmin.auth)
      .expect(200);
    expect(second.body.items.map((entry: Entry) => entry.id)).toEqual([all[2].id]);
    expect(second.body.nextCursor).toBeNull();

    const future = new Date(Date.now() + 60_000).toISOString();
    expect(await auditLogs({ caseRef: ref, from: future })).toEqual([]);
    await t.http
      .get('/api/v1/admin/audit-logs')
      .query({ from: future, to: new Date(0).toISOString() })
      .set(superAdmin.auth)
      .expect(400);
  });
});
