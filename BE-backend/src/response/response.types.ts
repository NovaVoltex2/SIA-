import type { Urgency } from '../network/network.types.js';

/**
 * SIA Response: a student's request for help, referred (with their consent) to a provider,
 * who handles it with case notes and messages.
 */

// ── Requests ──────────────────────────────────────────────────────────────────

export const REQUEST_STATUSES = [
  'draft', // started by the assistant (Phase 3), not yet sent
  'submitted',
  'triaged',
  'referred', // a consented referral is with a provider
  'in_progress', // the provider accepted it
  'resolved',
  'closed',
  'withdrawn',
  'escalated_emergency',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Allowed moves. Anything else is a 409; terminal statuses have none. */
export const REQUEST_TRANSITIONS: Record<RequestStatus, readonly RequestStatus[]> = {
  draft: ['submitted', 'withdrawn'],
  submitted: ['triaged', 'referred', 'withdrawn', 'escalated_emergency', 'closed'],
  triaged: ['referred', 'withdrawn', 'escalated_emergency', 'closed'],
  referred: ['in_progress', 'triaged', 'withdrawn', 'escalated_emergency', 'closed'],
  in_progress: ['resolved', 'triaged', 'withdrawn', 'escalated_emergency', 'closed'],
  resolved: ['closed', 'in_progress'],
  escalated_emergency: ['triaged', 'referred', 'in_progress', 'withdrawn', 'closed'],
  withdrawn: [],
  closed: [],
};

export const OPEN_REQUEST_STATUSES = REQUEST_STATUSES.filter(
  (status) => REQUEST_TRANSITIONS[status].length > 0,
);

export function canMoveRequest(from: RequestStatus, to: RequestStatus) {
  return REQUEST_TRANSITIONS[from].includes(to);
}

export interface HistoryEntry {
  status: string;
  /** User id; 'system' for automatic moves. */
  by: string;
  at: Date;
  /** Short and factual: history is not encrypted, case details belong in notes. */
  note?: string;
}

export interface AssistanceRequest {
  id: string;
  /** Human-friendly reference, e.g. SIA-2026-000123. */
  ref: string;
  studentId: string;
  category: string;
  urgency: Urgency;
  status: RequestStatus;
  title: string;
  /** Decrypted on read. */
  description: string;
  /** Staff-approved summary shared with providers in place of the description (Phase 3). */
  summary?: string;
  assignedProviderId?: string;
  history: HistoryEntry[];
  escalatedAt?: Date;
  closedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// ── Referrals ─────────────────────────────────────────────────────────────────

export const REFERRAL_STATUSES = [
  'pending_consent', // proposed; the provider sees nothing yet
  'sent',
  'info_requested',
  'accepted',
  'redirected',
  'declined',
  'closed',
  'cancelled', // consent refused or revoked, request withdrawn or closed
] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const REFERRAL_TRANSITIONS: Record<ReferralStatus, readonly ReferralStatus[]> = {
  pending_consent: ['sent', 'cancelled'],
  sent: ['accepted', 'info_requested', 'redirected', 'declined', 'cancelled'],
  // Back to `sent` when the student answers.
  info_requested: ['sent', 'accepted', 'redirected', 'declined', 'cancelled'],
  accepted: ['redirected', 'closed', 'cancelled'],
  redirected: [],
  declined: [],
  closed: [],
  cancelled: [],
};

/** At most one of these per request (enforced by a unique partial index). */
export const ACTIVE_REFERRAL_STATUSES = [
  'pending_consent',
  'sent',
  'info_requested',
  'accepted',
] as const satisfies readonly ReferralStatus[];

/** The provider may see the case: the student consented and it's still theirs (or was, once closed). */
export const PROVIDER_VISIBLE_STATUSES = [
  'sent',
  'info_requested',
  'accepted',
  'closed',
] as const satisfies readonly ReferralStatus[];

/** Student and provider can exchange messages. */
export const MESSAGING_STATUSES = [
  'sent',
  'info_requested',
  'accepted',
] as const satisfies readonly ReferralStatus[];

export function canMoveReferral(from: ReferralStatus, to: ReferralStatus) {
  return REFERRAL_TRANSITIONS[from].includes(to);
}

export const isActiveReferral = (status: ReferralStatus) =>
  (ACTIVE_REFERRAL_STATUSES as readonly ReferralStatus[]).includes(status);
export const providerCanSee = (status: ReferralStatus) =>
  (PROVIDER_VISIBLE_STATUSES as readonly ReferralStatus[]).includes(status);
export const canMessage = (status: ReferralStatus) =>
  (MESSAGING_STATUSES as readonly ReferralStatus[]).includes(status);

export interface Referral {
  id: string;
  requestId: string;
  studentId: string;
  toProviderId: string;
  /** Set when a provider redirected the case here. */
  fromProviderId?: string;
  status: ReferralStatus;
  consentId?: string;
  history: HistoryEntry[];
  sentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// ── Consent ───────────────────────────────────────────────────────────────────

/**
 * What the student agrees to share with the provider. `share_summary` (the request itself)
 * is required for a referral to be sent; `share_contact` adds their name and email.
 * `share_documents` arrives with attachments.
 */
export const CONSENT_SCOPES = ['share_summary', 'share_contact', 'share_documents'] as const;
export type ConsentScope = (typeof CONSENT_SCOPES)[number];

/** Bump when the consent wording shown to students changes; stored with every consent. */
export const CONSENT_TEXT_VERSION = '2026-12-v1';

export interface Consent {
  id: string;
  studentId: string;
  requestId: string;
  referralId: string;
  providerId: string;
  scopes: ConsentScope[];
  channel: 'web' | 'whatsapp';
  textVersion: string;
  grantedAt: Date;
  revokedAt?: Date;
}

// ── Case notes and messages ───────────────────────────────────────────────────

export const CASE_NOTE_TYPES = ['note', 'intervention', 'contact_attempt'] as const;
export type CaseNoteType = (typeof CASE_NOTE_TYPES)[number];

/** Written by provider staff; read by that provider's staff and by rights officers, never admins. */
export interface CaseNote {
  id: string;
  requestId: string;
  providerId: string;
  authorId: string;
  type: CaseNoteType;
  body: string;
  createdAt: Date;
}

/** One thread per referral, between the student and that provider. */
export interface ReferralMessage {
  id: string;
  referralId: string;
  requestId: string;
  authorId: string;
  from: 'student' | 'provider';
  body: string;
  createdAt: Date;
}
