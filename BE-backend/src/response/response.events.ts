/**
 * Domain events (EventEmitter2) for notifications (Phase 4) and the audit log.
 * Payloads carry ids only, never case content: listeners load what they may show.
 */
export const ResponseEvents = {
  requestSubmitted: 'request.submitted',
  requestEscalated: 'request.escalated',
  requestResolved: 'request.resolved',
  requestClosed: 'request.closed',
  requestWithdrawn: 'request.withdrawn',
  referralConsentNeeded: 'referral.consent_needed',
  referralSent: 'referral.sent',
  referralAccepted: 'referral.accepted',
  referralInfoRequested: 'referral.info_requested',
  referralDeclined: 'referral.declined',
  referralRedirected: 'referral.redirected',
  referralCancelled: 'referral.cancelled',
  messageCreated: 'referral.message_created',
} as const;

export interface ResponseEventPayload {
  requestId: string;
  ref: string;
  studentId: string;
  referralId?: string;
  providerId?: string;
  urgency?: string;
  /** Who caused it: a user id, or 'system'. */
  actorId: string;
}
