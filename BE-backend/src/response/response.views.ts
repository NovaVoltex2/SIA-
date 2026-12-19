import type { Provider } from '../network/network.types.js';
import type { User } from '../users/user.types.js';
import type {
  AssistanceRequest,
  CaseNote,
  Consent,
  Referral,
  ReferralMessage,
} from './response.types.js';

/**
 * What each audience may see of a case. Controllers return these, never the raw records,
 * so a new field stays private until a view adds it.
 */

const providerRef = (providers: Map<string, Provider>, id: string) => ({
  id,
  name: providers.get(id)?.name ?? 'Unknown provider',
});

/** The student's own request: everything they wrote, the referrals and their consents. */
export function studentRequestView(
  request: AssistanceRequest,
  referrals: Referral[] = [],
  consents: Consent[] = [],
  providers: Map<string, Provider> = new Map(),
) {
  return {
    ref: request.ref,
    category: request.category,
    urgency: request.urgency,
    status: request.status,
    title: request.title,
    description: request.description,
    // Who did it stays internal (staff ids); the student sees what happened and when.
    history: request.history.map(({ status, at, note }) => ({ status, at, ...(note && { note }) })),
    referrals: referrals.map((referral) => {
      const consent = consents.find((item) => item.referralId === referral.id);
      return {
        id: referral.id,
        status: referral.status,
        provider: providerRef(providers, referral.toProviderId),
        needsConsent: referral.status === 'pending_consent',
        ...(consent && {
          consent: {
            id: consent.id,
            scopes: consent.scopes,
            grantedAt: consent.grantedAt,
            ...(consent.revokedAt && { revokedAt: consent.revokedAt }),
          },
        }),
        createdAt: referral.createdAt,
      };
    }),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

export function studentRequestSummary(request: AssistanceRequest) {
  return {
    ref: request.ref,
    category: request.category,
    urgency: request.urgency,
    status: request.status,
    title: request.title,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

/** Triage staff: the request with who the student is, the referrals and the full history. */
export function triageRequestView(
  request: AssistanceRequest,
  student: User | null,
  referrals: Referral[],
  providers: Map<string, Provider>,
) {
  return {
    id: request.id,
    ref: request.ref,
    category: request.category,
    urgency: request.urgency,
    status: request.status,
    title: request.title,
    description: request.description,
    ...(request.summary && { summary: request.summary }),
    student: student
      ? { id: student.id, displayName: student.displayName, email: student.email }
      : { id: request.studentId },
    ...(request.assignedProviderId && {
      assignedProvider: providerRef(providers, request.assignedProviderId),
    }),
    referrals: referrals.map((referral) => ({
      id: referral.id,
      status: referral.status,
      provider: providerRef(providers, referral.toProviderId),
      ...(referral.fromProviderId && { fromProvider: providerRef(providers, referral.fromProviderId) }),
      history: referral.history,
      createdAt: referral.createdAt,
    })),
    history: request.history,
    ...(request.escalatedAt && { escalatedAt: request.escalatedAt }),
    ...(request.closedAt && { closedAt: request.closedAt }),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

export function triageRequestSummary(request: AssistanceRequest) {
  return {
    id: request.id,
    ref: request.ref,
    category: request.category,
    urgency: request.urgency,
    status: request.status,
    title: request.title,
    ...(request.assignedProviderId && { assignedProviderId: request.assignedProviderId }),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}

/** A referral in the provider's list: no case content. */
export function portalReferralSummary(referral: Referral, request: AssistanceRequest | undefined) {
  return {
    id: referral.id,
    status: referral.status,
    ...(request && {
      request: { ref: request.ref, category: request.category, urgency: request.urgency },
    }),
    sentAt: referral.sentAt,
    updatedAt: referral.updatedAt,
  };
}

/**
 * A provider's view of a referral. The case (and the student's identity, only with
 * `share_contact`) is included while the consent holds and the case is still theirs.
 */
export function portalReferralView(
  referral: Referral,
  request: AssistanceRequest,
  consent: Consent | null,
  student: User | null,
  providers: Map<string, Provider>,
  visible: boolean,
) {
  const base = {
    id: referral.id,
    status: referral.status,
    ...(referral.fromProviderId && { fromProvider: providerRef(providers, referral.fromProviderId) }),
    sentAt: referral.sentAt,
    history: referral.history.map(({ status, at, note }) => ({ status, at, ...(note && { note }) })),
  };
  if (!visible || !consent || consent.revokedAt) {
    return { ...base, request: { ref: request.ref } };
  }
  const shareContact = consent.scopes.includes('share_contact');
  return {
    ...base,
    consent: { scopes: consent.scopes, grantedAt: consent.grantedAt },
    request: {
      ref: request.ref,
      category: request.category,
      urgency: request.urgency,
      status: request.status,
      title: request.title,
      // A staff-approved summary replaces the student's own words when there is one.
      description: request.summary ?? request.description,
      createdAt: request.createdAt,
      ...(shareContact && student && {
        student: { displayName: student.displayName, email: student.email },
      }),
    },
  };
}

export function noteView(note: CaseNote, providers: Map<string, Provider>) {
  return {
    id: note.id,
    type: note.type,
    body: note.body,
    authorId: note.authorId,
    provider: providerRef(providers, note.providerId),
    createdAt: note.createdAt,
  };
}

export function messageView(message: ReferralMessage) {
  return { id: message.id, from: message.from, body: message.body, createdAt: message.createdAt };
}
