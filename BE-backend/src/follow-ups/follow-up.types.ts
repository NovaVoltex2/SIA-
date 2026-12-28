import type { TemplateKey } from '../notifications/notification.types.js';
import type { ReferralStatus, RequestStatus } from '../response/response.types.js';

/**
 * Follow-ups (plan §4 `follow_ups`, Phase 4 step 4): reminders and check-ins that fall due
 * later. Automatic ones are scheduled by listeners on the Response events and only fire if the
 * case is still where it was when they were scheduled; staff add custom check-ins; the
 * assistant schedules a check-in after filing a request. The worker sends them through
 * `NotificationsService.dispatch` (request ref only, like every notification).
 */

export const FOLLOW_UP_TYPES = [
  'consent_reminder', // referral pending_consent → student
  'info_reminder', // referral info_requested → student
  'provider_reminder', // referral sent, not accepted → provider staff
  'referral_sla', // referral sent, not accepted → rights officers + admins (high)
  'stale_case', // request in_progress with no status change → provider staff
  'resolved_check_in', // request resolved → student
  'agent_check_in', // request filed with the assistant → student
  'check_in', // set by staff: student or provider
] as const;
export type FollowUpType = (typeof FOLLOW_UP_TYPES)[number];

export const FOLLOW_UP_STATUSES = ['scheduled', 'done', 'cancelled', 'failed'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export const AUDIENCES = ['student', 'provider', 'triage'] as const;
export type FollowUpAudience = (typeof AUDIENCES)[number];

/** Who scheduled it: `system` (a listener), `agent` (the assistant) or a staff user id. */
export type FollowUpCreator = 'system' | 'agent' | (string & {});

/** Attempts before a follow-up is `failed`. */
export const MAX_FOLLOW_UP_ATTEMPTS = 5;
/** How long a claimed follow-up is held by one executor before another may take it again. */
export const CLAIM_LEASE_MS = 5 * 60_000;
/** Custom check-ins: at most this far ahead. */
export const MAX_CUSTOM_DUE_DAYS = 90;
export const MAX_NOTE_LENGTH = 200;

/** Fixed outcome codes (stored, shown to staff, audited): never free text. */
export const OUTCOMES = [
  'sent', // notifications dispatched
  'no_recipients', // nobody to notify (no active staff, account gone)
  'status_changed', // the case moved on since it was scheduled
  'request_finished', // closed or withdrawn
  'request_gone',
  'referral_gone',
  'no_provider', // provider check-in, but no provider has the case
  'cancelled_by_staff',
  'error', // last attempt failed
] as const;
export type FollowUpOutcome = (typeof OUTCOMES)[number];

/** The condition an automatic follow-up depends on, recorded when it is scheduled. */
export interface FollowUpCondition {
  /** Whose status counts. */
  subject: 'request' | 'referral';
  status: RequestStatus | ReferralStatus;
  /** When the subject entered that status (from its history): a later move cancels the follow-up. */
  since: Date;
}

export interface FollowUp {
  id: string;
  requestId: string;
  ref: string;
  referralId?: string;
  type: FollowUpType;
  audience: FollowUpAudience;
  dueAt: Date;
  status: FollowUpStatus;
  attempts: number;
  createdBy: FollowUpCreator;
  /** Automatic (system or agent): at most one scheduled per type and referral/request. */
  automatic: boolean;
  condition?: FollowUpCondition;
  /** Staff-created only; short, decrypted on read. */
  note?: string;
  claimedUntil?: Date;
  executedAt?: Date;
  outcome?: FollowUpOutcome;
  createdAt: Date;
  updatedAt: Date;
}

/** The audience and template of each type (custom check-ins pick theirs). */
export const TYPE_AUDIENCE: Record<Exclude<FollowUpType, 'check_in'>, FollowUpAudience> = {
  consent_reminder: 'student',
  info_reminder: 'student',
  provider_reminder: 'provider',
  referral_sla: 'triage',
  stale_case: 'provider',
  resolved_check_in: 'student',
  agent_check_in: 'student',
};

export function templateFor(type: FollowUpType, audience: FollowUpAudience): TemplateKey {
  switch (type) {
    case 'consent_reminder':
      return 'follow_up.consent_reminder';
    case 'info_reminder':
      return 'follow_up.info_reminder';
    case 'provider_reminder':
      return 'follow_up.provider_reminder';
    case 'referral_sla':
      return 'follow_up.referral_sla';
    case 'stale_case':
      return 'follow_up.stale_case';
    case 'resolved_check_in':
      return 'follow_up.resolved_check_in';
    case 'agent_check_in':
      return 'follow_up.check_in';
    case 'check_in':
      return audience === 'provider' ? 'follow_up.provider_check_in' : 'follow_up.check_in';
  }
}

// ── Events (ids and fixed codes only) ────────────────────────────────────────

export const FollowUpEvents = {
  scheduled: 'follow_up.scheduled',
  executed: 'follow_up.executed',
  cancelled: 'follow_up.cancelled',
  failed: 'follow_up.failed',
} as const;

export interface FollowUpEventPayload {
  followUpId: string;
  requestId: string;
  ref: string;
  referralId?: string;
  type: FollowUpType;
  /** A user id, `system` or `agent`. */
  actorId: string;
  outcome?: FollowUpOutcome;
}
