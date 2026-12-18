import type { FollowUp } from './follow-up.types.js';

/**
 * What each audience sees of a follow-up. Controllers return these, never the raw records:
 * the claim, the recorded condition and the creator's id stay internal.
 */

const createdByKind = (followUp: FollowUp) =>
  followUp.createdBy === 'system' || followUp.createdBy === 'agent' ? followUp.createdBy : 'staff';

function baseView(followUp: FollowUp) {
  return {
    id: followUp.id,
    ref: followUp.ref,
    type: followUp.type,
    audience: followUp.audience,
    dueAt: followUp.dueAt,
    status: followUp.status,
    attempts: followUp.attempts,
    createdBy: createdByKind(followUp),
    ...(followUp.executedAt && { executedAt: followUp.executedAt }),
    ...(followUp.outcome && { outcome: followUp.outcome }),
    createdAt: followUp.createdAt,
  };
}

/** Triage (admins, rights officers): everything, with the staff note and who set it. */
export function triageFollowUpView(followUp: FollowUp) {
  return {
    ...baseView(followUp),
    ...(followUp.referralId && { referralId: followUp.referralId }),
    ...(createdByKind(followUp) === 'staff' && { createdById: followUp.createdBy }),
    ...(followUp.note && { note: followUp.note }),
  };
}

/** Provider staff: their referral's follow-ups, without staff notes. */
export function portalFollowUpView(followUp: FollowUp) {
  return baseView(followUp);
}
