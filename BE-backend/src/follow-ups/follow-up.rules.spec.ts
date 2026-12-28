import { envSchema } from '../config/env.schema.js';
import type { AssistanceRequest, Referral } from '../response/response.types.js';
import {
  afterFailure,
  dueAtFor,
  followUpDelays,
  recheck,
  retryDelayMs,
  statusSince,
} from './follow-up.rules.js';
import { MAX_FOLLOW_UP_ATTEMPTS, templateFor, type FollowUp } from './follow-up.types.js';

const env = envSchema.parse({
  MONGODB_URI: 'mongodb://localhost:27017/sia',
  AUTH_ACCESS_TOKEN_KEY: 'x'.repeat(32),
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
});
const HOUR = 3_600_000;
const t0 = new Date('2026-12-01T08:00:00Z');
const at = (hours: number) => new Date(t0.getTime() + hours * HOUR);

function request(over: Partial<AssistanceRequest> = {}): AssistanceRequest {
  return {
    id: 'r1',
    ref: 'SIA-2026-000001',
    studentId: 's1',
    category: 'housing',
    urgency: 'medium',
    status: 'in_progress',
    title: 't',
    description: 'd',
    history: [
      { status: 'submitted', by: 's1', at: t0 },
      { status: 'referred', by: 's1', at: at(1) },
      { status: 'in_progress', by: 'p1', at: at(2) },
    ],
    createdAt: t0,
    updatedAt: t0,
    ...over,
  };
}

function referral(over: Partial<Referral> = {}): Referral {
  return {
    id: 'x1',
    requestId: 'r1',
    studentId: 's1',
    toProviderId: 'p',
    status: 'sent',
    history: [
      { status: 'pending_consent', by: 'o1', at: t0 },
      { status: 'sent', by: 's1', at: at(1) },
    ],
    createdAt: t0,
    updatedAt: t0,
    ...over,
  };
}

function followUp(over: Partial<FollowUp> = {}): FollowUp {
  return {
    id: 'f1',
    requestId: 'r1',
    ref: 'SIA-2026-000001',
    referralId: 'x1',
    type: 'provider_reminder',
    audience: 'provider',
    dueAt: at(25),
    status: 'scheduled',
    attempts: 1,
    createdBy: 'system',
    automatic: true,
    condition: { subject: 'referral', status: 'sent', since: at(1) },
    createdAt: at(1),
    updatedAt: at(1),
    ...over,
  };
}

describe('follow-up due times', () => {
  const delays = followUpDelays(env);

  it('come from the environment defaults, in hours and days', () => {
    expect(dueAtFor('consent_reminder', t0, delays)).toEqual(at(48));
    expect(dueAtFor('provider_reminder', t0, delays)).toEqual(at(24));
    expect(dueAtFor('referral_sla', t0, delays)).toEqual(at(48));
    expect(dueAtFor('info_reminder', t0, delays)).toEqual(at(72));
    expect(dueAtFor('stale_case', t0, delays)).toEqual(at(7 * 24));
    expect(dueAtFor('resolved_check_in', t0, delays)).toEqual(at(7 * 24));
    expect(dueAtFor('agent_check_in', t0, delays)).toEqual(at(3 * 24));
  });

  it('follow configured values', () => {
    const custom = followUpDelays({ ...env, FOLLOW_UP_REFERRAL_SLA_HOURS: 12, FOLLOW_UP_STALE_CASE_DAYS: 2 });
    expect(dueAtFor('referral_sla', t0, custom)).toEqual(at(12));
    expect(dueAtFor('stale_case', t0, custom)).toEqual(at(48));
  });

  it('count from when the record entered its status, ignoring same-status entries', () => {
    expect(statusSince(request())).toEqual(at(2));
    // A reclassification adds an entry without changing the status.
    const reclassified = request({ history: [...request().history, { status: 'in_progress', by: 'o1', at: at(5) }] });
    expect(statusSince(reclassified)).toEqual(at(2));
    // Moving away and back starts again.
    const reopened = request({
      history: [
        ...request().history,
        { status: 'resolved', by: 'p1', at: at(5) },
        { status: 'in_progress', by: 'p1', at: at(6) },
      ],
    });
    expect(statusSince(reopened)).toEqual(at(6));
    expect(statusSince(request({ history: [] }))).toEqual(t0);
  });
});

describe('follow-up re-check at execution', () => {
  it('holds while the subject is still in the recorded status since the same moment', () => {
    expect(recheck(followUp(), request({ status: 'referred' }), referral())).toEqual({ ok: true });
  });

  it('fails when the referral moved on (accepted, or away and back)', () => {
    const accepted = referral({ status: 'accepted', history: [...referral().history, { status: 'accepted', by: 'p1', at: at(3) }] });
    expect(recheck(followUp(), request(), accepted)).toEqual({ ok: false, outcome: 'status_changed' });
    const backToSent = referral({
      history: [
        ...referral().history,
        { status: 'info_requested', by: 'p1', at: at(3) },
        { status: 'sent', by: 's1', at: at(4) },
      ],
    });
    expect(recheck(followUp(), request(), backToSent)).toEqual({ ok: false, outcome: 'status_changed' });
  });

  it('fails when the request is finished or gone, or the referral is gone', () => {
    expect(recheck(followUp(), request({ status: 'closed' }), referral())).toEqual({ ok: false, outcome: 'request_finished' });
    expect(recheck(followUp(), request({ status: 'withdrawn' }), referral())).toEqual({ ok: false, outcome: 'request_finished' });
    expect(recheck(followUp(), null, referral())).toEqual({ ok: false, outcome: 'request_gone' });
    expect(recheck(followUp(), request(), null)).toEqual({ ok: false, outcome: 'referral_gone' });
  });

  it('checks request conditions (stale case, resolved check-in) the same way', () => {
    const stale = followUp({ type: 'stale_case', condition: { subject: 'request', status: 'in_progress', since: at(2) } });
    expect(recheck(stale, request(), null)).toEqual({ ok: true });
    const resolved = request({ status: 'resolved', history: [...request().history, { status: 'resolved', by: 'p1', at: at(9) }] });
    expect(recheck(stale, resolved, null)).toEqual({ ok: false, outcome: 'status_changed' });
  });

  it('needs a provider that still has the case for a provider check-in', () => {
    const custom = followUp({ type: 'check_in', audience: 'provider', automatic: false, createdBy: 'u1', condition: undefined });
    expect(recheck(custom, request(), referral({ status: 'accepted' }))).toEqual({ ok: true });
    expect(recheck(custom, request(), referral({ status: 'declined' }))).toEqual({ ok: false, outcome: 'no_provider' });
    expect(recheck(custom, request(), referral({ status: 'pending_consent' }))).toEqual({ ok: false, outcome: 'no_provider' });
    expect(recheck(custom, request(), null)).toEqual({ ok: false, outcome: 'no_provider' });
    const student = followUp({ type: 'check_in', audience: 'student', automatic: false, condition: undefined });
    expect(recheck(student, request({ status: 'triaged' }), null)).toEqual({ ok: true });
  });
});

describe('follow-up retries', () => {
  it('back off, then give up after the last attempt', () => {
    expect([1, 2, 3, 4, 5].map(retryDelayMs)).toEqual([1, 4, 16, 60, 60].map((m) => m * 60_000));
    expect(afterFailure(1, t0)).toEqual({ status: 'scheduled', dueAt: new Date(t0.getTime() + 60_000) });
    expect(afterFailure(MAX_FOLLOW_UP_ATTEMPTS, t0)).toEqual({ status: 'failed' });
  });
});

describe('follow-up templates', () => {
  it('map each type and audience to a notification template', () => {
    expect(templateFor('referral_sla', 'triage')).toBe('follow_up.referral_sla');
    expect(templateFor('agent_check_in', 'student')).toBe('follow_up.check_in');
    expect(templateFor('check_in', 'student')).toBe('follow_up.check_in');
    expect(templateFor('check_in', 'provider')).toBe('follow_up.provider_check_in');
  });
});
