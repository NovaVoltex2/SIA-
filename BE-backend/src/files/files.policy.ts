import { Policy } from '@nestjs/authorization';
import {
  providerCanSee,
  type AssistanceRequest,
  type Consent,
  type Referral,
} from '../response/response.types.js';
import { hasAnyRole, isAdmin, STAFF_ROLES, type User } from '../users/user.types.js';

/** A provider's way to a request's documents: its referral and the consent behind it. */
export interface SharedCase {
  referral: Referral;
  consent: Consent | null;
}

/**
 * Who may see a request's attachments: the student who owns the request; a provider while it
 * can see the case and the student consented with `share_documents`; triage (admins and
 * rights officers). Everyone else gets a 404 from the services.
 */
@Policy()
export class FilesPolicy {
  /** Students attach files to their requests. */
  attach(user: User | null) {
    return hasAnyRole(user, ['student']);
  }

  /** Provider portal: staff linked to a provider. */
  portal(user: User | null) {
    return hasAnyRole(user, STAFF_ROLES) && !!user?.providerId;
  }

  /** Admins and rights officers, as for the triage queue. */
  triage(user: User | null) {
    return isAdmin(user) || hasAnyRole(user, ['rights_officer']);
  }

  /** The student's own request. */
  own(user: User, request: AssistanceRequest) {
    return request.studentId === user.id;
  }

  /** Documents shared with the user's provider: case visible, consent live and covering documents. */
  readShared(user: User, shared: SharedCase) {
    const { referral, consent } = shared;
    return (
      this.portal(user) &&
      referral.toProviderId === user.providerId &&
      providerCanSee(referral.status) &&
      !!consent &&
      consent.referralId === referral.id &&
      !consent.revokedAt &&
      consent.scopes.includes('share_documents')
    );
  }
}
