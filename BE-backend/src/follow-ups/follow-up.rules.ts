import type { Env } from '../config/env.schema.js';
import {
  isActiveReferral,
  providerCanSee,
  REQUEST_TRANSITIONS,
  type AssistanceRequest,
  type HistoryEntry,
  type Referral,
} from '../response/response.types.js';
import {
  MAX_FOLLOW_UP_ATTEMPTS,
  type FollowUp,
  type FollowUpOutcome,
  type FollowUpType,
} from './follow-up.types.js';

/** Pure rules of follow-ups: when they fall due, whether they still apply, how they retry. */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type AutomaticType = Exclude<FollowUpType, 'check_in'>;
export type FollowUpDelays = Record<AutomaticType, number>;

type DelayEnv = Pick<
  Env,
  | 'FOLLOW_UP_CONSENT_REMINDER_HOURS'
  | 'FOLLOW_UP_PROVIDER_REMINDER_HOURS'
  | 'FOLLOW_UP_REFERRAL_SLA_HOURS'
  | 'FOLLOW_UP_INFO_REMINDER_HOURS'
  | 'FOLLOW_UP_STALE_CASE_DAYS'
  | 'FOLLOW_UP_RESOLVED_CHECKIN_DAYS'
  | 'FOLLOW_UP_AGENT_CHECKIN_DAYS'
>;

/** Delays in milliseconds, from the environment (validated by env.schema.ts). */
export function followUpDelays(env: DelayEnv): FollowUpDelays {
  return {
    consent_reminder: env.FOLLOW_UP_CONSENT_REMINDER_HOURS * HOUR,
    provider_reminder: env.FOLLOW_UP_PROVIDER_REMINDER_HOURS * HOUR,
    referral_sla: env.FOLLOW_UP_REFERRAL_SLA_HOURS * HOUR,
    info_reminder: env.FOLLOW_UP_INFO_REMINDER_HOURS * HOUR,
    stale_case: env.FOLLOW_UP_STALE_CASE_DAYS * DAY,
    resolved_check_in: env.FOLLOW_UP_RESOLVED_CHECKIN_DAYS * DAY,
    agent_check_in: env.FOLLOW_UP_AGENT_CHECKIN_DAYS * DAY,
  };
}

/** Due a fixed delay after the case entered the status (not after the event was handled). */
export function dueAtFor(type: AutomaticType, since: Date, delays: FollowUpDelays): Date {
  return new Date(since.getTime() + delays[type]);
}

/**
 * When the record entered its current status: the first entry of the trailing run of history
 * entries with that status (a reclassification adds an entry without a status change).
 */
export function statusSince(record: { status: string; history: HistoryEntry[]; createdAt: Date }): Date {
  let since: Date | undefined;
  for (let i = record.history.length - 1; i >= 0; i--) {
    if (record.history[i].status !== record.status) break;
    since = record.history[i].at;
  }
  return since ?? record.createdAt;
}

export const isFinished = (request: AssistanceRequest) => REQUEST_TRANSITIONS[request.status].length === 0;

export type Recheck = { ok: true } | { ok: false; outcome: FollowUpOutcome };

/**
 * Whether a due follow-up still applies, from the current request and referral (null when not
 * found). Every follow-up stops once the request is closed or withdrawn. An automatic one also
 * needs its subject still in the recorded status, entered at the same moment (moving away and
 * back counts as a change). A provider check-in needs a provider that can still see the case.
 */
export function recheck(followUp: FollowUp, request: AssistanceRequest | null, referral: Referral | null): Recheck {
  if (!request) return { ok: false, outcome: 'request_gone' };
  if (isFinished(request)) return { ok: false, outcome: 'request_finished' };

  const condition = followUp.condition;
  if (condition) {
    const subject = condition.subject === 'referral' ? referral : request;
    if (!subject) return { ok: false, outcome: 'referral_gone' };
    if (subject.status !== condition.status) return { ok: false, outcome: 'status_changed' };
    if (statusSince(subject).getTime() !== new Date(condition.since).getTime()) {
      return { ok: false, outcome: 'status_changed' };
    }
  }

  if (followUp.type === 'check_in' && followUp.audience === 'provider') {
    if (!referral || !isActiveReferral(referral.status) || !providerCanSee(referral.status)) {
      return { ok: false, outcome: 'no_provider' };
    }
  }
  return { ok: true };
}

/** Delay before retrying after the `attempts`-th failure: 1, 4, 16, 60, 60… minutes. */
export function retryDelayMs(attempts: number): number {
  return Math.min(60, 4 ** Math.max(0, attempts - 1)) * 60_000;
}

/** After a failed attempt: try again later, or give up. */
export function afterFailure(attempts: number, now: Date): { status: 'failed' } | { status: 'scheduled'; dueAt: Date } {
  return attempts >= MAX_FOLLOW_UP_ATTEMPTS
    ? { status: 'failed' }
    : { status: 'scheduled', dueAt: new Date(now.getTime() + retryDelayMs(attempts)) };
}
