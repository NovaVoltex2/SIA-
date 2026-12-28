import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service.js';
import { FollowUpsService } from '../src/follow-ups/follow-ups.service.js';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

const DESCRIPTION = `Private details ${randomUUID()}: my landlord keeps the deposit.`;
const HOUR = 3_600_000;

interface FollowUpView {
  id: string;
  ref: string;
  type: string;
  audience: string;
  dueAt: string;
  status: string;
  attempts: number;
  createdBy: string;
  outcome?: string;
  note?: string;
  referralId?: string;
}

/** Polls until `check` returns a value (or stops throwing). */
async function eventually<T>(check: () => Promise<T | undefined | null | false>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError ?? new Error('Timed out waiting');
}

/**
 * Follow-ups end to end: Response events schedule them, the executor (called directly here, as
 * the worker's job does every minute) sends them once they are due. Instead of waiting, tests
 * move `dueAt` of their own follow-ups into the past; nothing else in the database is due.
 */
describe('Follow-ups (e2e)', () => {
  let t: TestApp;
  let db: Connection;
  let service: FollowUpsService;
  let admin: SignedInUser;
  let officer: SignedInUser;
  let providerA: string;
  let staffA: SignedInUser;
  let staffB: SignedInUser;

  beforeAll(async () => {
    t = await createTestApp();
    db = t.app.get<Connection>(getConnectionToken());
    service = t.app.get(FollowUpsService);
    await t.app.get(CategoriesRepository).createIfMissing({
      slug: 'housing',
      label: 'Housing',
      sensitivity: 'low',
      defaultUrgency: 'medium',
    });
    const providers = t.app.get(ProvidersRepository);
    const make = (name: string) =>
      providers.create({
        name,
        type: 'legal',
        categories: ['housing'],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      });
    providerA = (await make('Follow-ups Test Clinic A')).id;
    const providerB = (await make('Follow-ups Test Clinic B')).id;
    admin = await t.signedIn(['admin']);
    officer = await t.signedIn(['rights_officer']);
    staffA = await t.signedIn(['provider'], { providerId: providerA });
    staffB = await t.signedIn(['provider'], { providerId: providerB });
  });

  afterAll(async () => {
    await t?.app.close();
  });

  async function submit(student: SignedInUser) {
    const res = await t.http
      .post('/api/v1/requests')
      .set(student.auth)
      .send({ category: 'housing', title: 'Deposit not returned (follow-ups suite)', description: DESCRIPTION })
      .expect(201);
    return res.body.ref as string;
  }

  async function propose(ref: string) {
    const res = await t.http
      .post(`/api/v1/triage/requests/${ref}/referrals`)
      .set(admin.auth)
      .send({ providerId: providerA })
      .expect(200);
    return res.body.referrals.at(-1).id as string;
  }

  async function consent(student: SignedInUser, ref: string, referralId: string) {
    await t.http
      .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
      .set(student.auth)
      .send({ scopes: ['share_summary'] })
      .expect(200);
  }

  /** A request referred to provider A, with the student's consent (referral `sent`). */
  async function sentReferral() {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    const referralId = await propose(ref);
    await consent(student, ref, referralId);
    return { student, ref, referralId };
  }

  async function list(ref: string, as: SignedInUser = officer) {
    const res = await t.http.get(`/api/v1/triage/requests/${ref}/follow-ups`).set(as.auth).expect(200);
    return res.body as FollowUpView[];
  }

  /** Waits for a follow-up of `type` in `status` (listeners run after the response). */
  const waitFor = (ref: string, type: string, status = 'scheduled') =>
    eventually(async () => (await list(ref)).find((f) => f.type === type && f.status === status));

  /** Makes these follow-ups due now. */
  async function makeDue(...ids: string[]) {
    await db
      .collection('follow_ups')
      .updateMany(
        { _id: { $in: ids.map((id) => new Types.ObjectId(id)) } },
        { $set: { dueAt: new Date(Date.now() - 1000) } },
      );
  }

  const notificationsFor = (userId: string, templateKey: string) =>
    db.collection('notifications').find({ userId, templateKey, channel: 'in_app' }).toArray();

  it('reminds the provider of an unaccepted referral, then escalates to rights officers and admins', async () => {
    const { student, ref, referralId } = await sentReferral();

    const reminder = await waitFor(ref, 'provider_reminder');
    const sla = await waitFor(ref, 'referral_sla');
    // Consent was given, so the consent reminder is cancelled.
    expect(await waitFor(ref, 'consent_reminder', 'cancelled')).toMatchObject({ outcome: 'status_changed' });
    expect(reminder).toMatchObject({ audience: 'provider', createdBy: 'system', referralId, attempts: 0 });
    expect(sla).toMatchObject({ audience: 'triage' });
    const sentAt = new Date((await db.collection('referrals').findOne({ _id: new Types.ObjectId(referralId) }))!.sentAt);
    expect(Math.abs(new Date(reminder.dueAt).getTime() - (sentAt.getTime() + 24 * HOUR))).toBeLessThan(1000);
    expect(Math.abs(new Date(sla.dueAt).getTime() - (sentAt.getTime() + 48 * HOUR))).toBeLessThan(1000);

    // The reminder falls due first: provider A's staff hear about it, nobody else.
    await makeDue(reminder.id);
    await service.runDue();
    expect((await list(ref)).find((f) => f.id === reminder.id)).toMatchObject({ status: 'done', outcome: 'sent', attempts: 1 });
    const [toStaff] = await notificationsFor(staffA.user.id, 'follow_up.provider_reminder');
    expect(toStaff).toMatchObject({ data: { ref }, priority: 'normal' });
    expect(await notificationsFor(staffB.user.id, 'follow_up.provider_reminder')).toHaveLength(0);
    expect(await notificationsFor(officer.user.id, 'follow_up.provider_reminder')).toHaveLength(0);
    expect((await list(ref)).find((f) => f.id === sla.id)?.status).toBe('scheduled');

    // Still not accepted: the SLA escalation reaches rights officers and admins, at high priority.
    await makeDue(sla.id);
    await service.runDue();
    expect((await list(ref)).find((f) => f.id === sla.id)).toMatchObject({ status: 'done', outcome: 'sent' });
    for (const user of [officer, admin]) {
      const rows = (await notificationsFor(user.user.id, 'follow_up.referral_sla')).filter((row) => row.data.ref === ref);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ priority: 'high' });
    }
    expect(await notificationsFor(staffA.user.id, 'follow_up.referral_sla')).toHaveLength(0);
    expect(await notificationsFor(student.user.id, 'follow_up.referral_sla')).toHaveLength(0);

    // Rows carry the ref only; the audit trail has the executions under the case.
    expect(JSON.stringify(await db.collection('follow_ups').find({ ref }).toArray())).not.toContain('landlord');
    await t.app.get(AuditService).flush();
    const audited = await db.collection('audit_logs').find({ caseRef: ref, resourceType: 'follow_up' }).toArray();
    expect(audited.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['follow_up.scheduled', 'follow_up.cancelled', 'follow_up.executed']),
    );
    expect(
      audited.find((entry) => entry.action === 'follow_up.executed' && entry.resourceId === reminder.id),
    ).toMatchObject({
      actorId: 'system',
      resourceId: reminder.id,
      meta: { type: 'provider_reminder', outcome: 'sent' },
    });
  });

  it('cancels the reminders when the referral is accepted first, and re-checks before sending', async () => {
    const { ref, referralId } = await sentReferral();
    const reminder = await waitFor(ref, 'provider_reminder');
    await waitFor(ref, 'referral_sla');

    await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staffA.auth).expect(200);
    expect(await waitFor(ref, 'provider_reminder', 'cancelled')).toMatchObject({ id: reminder.id, outcome: 'status_changed' });
    expect(await waitFor(ref, 'referral_sla', 'cancelled')).toMatchObject({ outcome: 'status_changed' });
    // In progress now: the stale-case nudge is scheduled instead.
    expect(await waitFor(ref, 'stale_case')).toMatchObject({ audience: 'provider', referralId });

    // Even if the eager cancellation had been missed, the executor checks the case first.
    await db
      .collection('follow_ups')
      .updateOne({ _id: new Types.ObjectId(reminder.id) }, { $set: { status: 'scheduled' }, $unset: { outcome: '' } });
    await makeDue(reminder.id);
    await service.runDue();
    expect((await list(ref)).find((f) => f.id === reminder.id)).toMatchObject({ status: 'cancelled', outcome: 'status_changed' });
    const sent = (await notificationsFor(staffA.user.id, 'follow_up.provider_reminder')).filter((row) => row.data.ref === ref);
    expect(sent).toHaveLength(0);
  });

  it('checks in with the student after the request is resolved', async () => {
    const { student, ref, referralId } = await sentReferral();
    await t.http.post(`/api/v1/portal/referrals/${referralId}/accept`).set(staffA.auth).expect(200);
    await waitFor(ref, 'stale_case');
    await t.http.patch(`/api/v1/portal/requests/${ref}/status`).set(staffA.auth).send({ status: 'resolved' }).expect(200);

    const checkIn = await waitFor(ref, 'resolved_check_in');
    expect(await waitFor(ref, 'stale_case', 'cancelled')).toMatchObject({ outcome: 'status_changed' });
    expect(checkIn).toMatchObject({ audience: 'student', createdBy: 'system' });

    await makeDue(checkIn.id);
    await service.runDue();
    const rows = await notificationsFor(student.user.id, 'follow_up.resolved_check_in');
    expect(rows).toHaveLength(1);
    expect(rows[0].data).toEqual({ ref });

    // Closing the request cancels whatever is still scheduled on it.
    await t.http
      .post(`/api/v1/triage/requests/${ref}/follow-ups`)
      .set(officer.auth)
      .send({ dueAt: new Date(Date.now() + 2 * 24 * HOUR).toISOString(), audience: 'student' })
      .expect(201);
    await t.http.post(`/api/v1/requests/${ref}/close`).set(student.auth).send({}).expect(200);
    expect(await waitFor(ref, 'check_in', 'cancelled')).toMatchObject({ outcome: 'request_finished' });
  });

  it('lets triage staff schedule, list and cancel custom check-ins', async () => {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    const inTwoDays = new Date(Date.now() + 2 * 24 * HOUR).toISOString();
    const note = `Call back after exams ${randomUUID().slice(0, 6)}`;

    const created = await t.http
      .post(`/api/v1/triage/requests/${ref}/follow-ups`)
      .set(officer.auth)
      .send({ dueAt: inTwoDays, audience: 'student', note })
      .expect(201);
    expect(created.body).toMatchObject({
      ref,
      type: 'check_in',
      audience: 'student',
      status: 'scheduled',
      createdBy: 'staff',
      createdById: officer.user.id,
      note,
      dueAt: inTwoDays,
    });
    // The note is encrypted at rest.
    const raw = await db.collection('follow_ups').findOne({ _id: new Types.ObjectId(created.body.id) });
    expect(raw?.noteEnc).toMatch(/^v1:/);
    expect(JSON.stringify(raw)).not.toContain('Call back');

    // Admins may too; the list has both, soonest first.
    const later = await t.http
      .post(`/api/v1/triage/requests/${ref}/follow-ups`)
      .set(admin.auth)
      .send({ dueAt: new Date(Date.now() + 5 * 24 * HOUR).toISOString(), audience: 'student' })
      .expect(201);
    expect((await list(ref, admin)).map((f) => f.id)).toEqual([created.body.id, later.body.id]);

    // Validation: past, too far ahead, unknown audience, provider without a case.
    const post = (body: object) => t.http.post(`/api/v1/triage/requests/${ref}/follow-ups`).set(officer.auth).send(body);
    await post({ dueAt: new Date(Date.now() - HOUR).toISOString(), audience: 'student' }).expect(400);
    await post({ dueAt: new Date(Date.now() + 91 * 24 * HOUR).toISOString(), audience: 'student' }).expect(400);
    await post({ dueAt: inTwoDays, audience: 'admin' }).expect(400);
    await post({ dueAt: inTwoDays, audience: 'student', note: 'x'.repeat(201) }).expect(400);
    await post({ dueAt: inTwoDays, audience: 'provider' }).expect(409);
    await t.http
      .post('/api/v1/triage/requests/SIA-1999-999999/follow-ups')
      .set(officer.auth)
      .send({ dueAt: inTwoDays, audience: 'student' })
      .expect(404);

    // Cancel: once (204), then 409; unknown or another request's follow-up: 404.
    await t.http.delete(`/api/v1/triage/requests/${ref}/follow-ups/${later.body.id}`).set(officer.auth).expect(204);
    await t.http.delete(`/api/v1/triage/requests/${ref}/follow-ups/${later.body.id}`).set(officer.auth).expect(409);
    await t.http
      .delete(`/api/v1/triage/requests/${ref}/follow-ups/${new Types.ObjectId().toString()}`)
      .set(officer.auth)
      .expect(404);
    const otherRef = await submit(student);
    await t.http.delete(`/api/v1/triage/requests/${otherRef}/follow-ups/${created.body.id}`).set(officer.auth).expect(404);
    expect((await list(ref)).find((f) => f.id === later.body.id)).toMatchObject({
      status: 'cancelled',
      outcome: 'cancelled_by_staff',
    });

    // The remaining one reaches the student when due, without the staff note.
    await makeDue(created.body.id);
    await service.runDue();
    const rows = await notificationsFor(student.user.id, 'follow_up.check_in');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('Call back');
  });

  it('shows providers only their own referral’s follow-ups, and refuses other roles', async () => {
    const { student, ref } = await sentReferral();
    await waitFor(ref, 'provider_reminder');
    await t.http
      .post(`/api/v1/triage/requests/${ref}/follow-ups`)
      .set(officer.auth)
      .send({ dueAt: new Date(Date.now() + 24 * HOUR).toISOString(), audience: 'provider', note: 'Ask about the hearing date' })
      .expect(201);

    const mine = await t.http.get(`/api/v1/portal/requests/${ref}/follow-ups`).set(staffA.auth).expect(200);
    const types = (mine.body as FollowUpView[]).map((f) => f.type).sort();
    // Not the escalation about them, nor the pre-consent reminder; no staff notes.
    expect(types).toEqual(['check_in', 'provider_reminder']);
    expect(JSON.stringify(mine.body)).not.toContain('hearing');

    // Another provider, a student, and a case not yet consented: 404 or 403.
    await t.http.get(`/api/v1/portal/requests/${ref}/follow-ups`).set(staffB.auth).expect(404);
    const pending = await submit(student);
    await propose(pending);
    await t.http.get(`/api/v1/portal/requests/${pending}/follow-ups`).set(staffA.auth).expect(404);
    await t.http.get(`/api/v1/portal/requests/${ref}/follow-ups`).set(student.auth).expect(403);
    await t.http.get(`/api/v1/portal/requests/${ref}/follow-ups`).set(admin.auth).expect(403);
    await t.http.get(`/api/v1/triage/requests/${ref}/follow-ups`).set(student.auth).expect(403);
    await t.http.get(`/api/v1/triage/requests/${ref}/follow-ups`).set(staffA.auth).expect(403);
    await t.http
      .post(`/api/v1/triage/requests/${ref}/follow-ups`)
      .set(staffA.auth)
      .send({ dueAt: new Date(Date.now() + HOUR).toISOString(), audience: 'student' })
      .expect(403);
    await t.http.get(`/api/v1/triage/requests/${ref}/follow-ups`).expect(401);
  });

  it('claims each due follow-up once, even with two executors at the same time', async () => {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await t.http
        .post(`/api/v1/triage/requests/${ref}/follow-ups`)
        .set(officer.auth)
        .send({ dueAt: new Date(Date.now() + (i + 1) * HOUR).toISOString(), audience: 'student' })
        .expect(201);
      ids.push(res.body.id);
    }
    await makeDue(...ids);

    const [first, second] = await Promise.all([service.runDue(), service.runDue()]);
    expect(first.done + second.done).toBeGreaterThanOrEqual(3);
    expect(await notificationsFor(student.user.id, 'follow_up.check_in')).toHaveLength(3);
    for (const followUp of (await list(ref)).filter((f) => ids.includes(f.id))) {
      expect(followUp).toMatchObject({ status: 'done', attempts: 1 });
    }
    // A third run finds nothing more to send.
    await service.runDue();
    expect(await notificationsFor(student.user.id, 'follow_up.check_in')).toHaveLength(3);
  });

  it("schedules the assistant's check-in once per request", async () => {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    const requestId = (await db.collection('assistance_requests').findOne({ ref }))!._id.toString();
    const first = await service.scheduleAgentCheckIn(requestId);
    expect(first).toMatchObject({ type: 'agent_check_in', audience: 'student', createdBy: 'agent', status: 'scheduled' });
    expect(Math.abs(first!.dueAt.getTime() - (Date.now() + 3 * 24 * HOUR))).toBeLessThan(5000);
    expect(await service.scheduleAgentCheckIn(requestId)).toBeNull();
    expect((await list(ref)).filter((f) => f.type === 'agent_check_in')).toHaveLength(1);
  });
});
