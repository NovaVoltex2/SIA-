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
  // For the audit log: every status move, consent change and case note.
  requestStatusChanged: 'request.status_changed',
  referralStatusChanged: 'referral.status_changed',
  requestReclassified: 'request.reclassified',
  consentGranted: 'consent.granted',
  consentRevoked: 'consent.revoked',
  caseNoteCreated: 'case_note.created',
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
  consentId?: string;
  noteId?: string;
  /** Names of the fields that changed (never their values), e.g. for `request.reclassified`. */
  changed?: string[];
}

/** `request.status_changed` / `referral.status_changed`, emitted by CaseWorkflow on every move. */
export interface StatusChangedPayload {
  /** The request, or the referral, that moved. */
  id: string;
  requestId: string;
  /** Set for requests; a referral's listeners look it up from `requestId` if they need it. */
  ref?: string;
  from: string;
  to: string;
  actorId: string;
}
