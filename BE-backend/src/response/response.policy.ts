import { Policy } from '@nestjs/authorization';
import { hasAnyRole, isAdmin, STAFF_ROLES, type User } from '../users/user.types.js';
import type { AssistanceRequest, Referral } from './response.types.js';

/**
 * Case visibility (plan §6): a student sees only their own requests; a provider only cases
 * referred to it with consent; triage staff (admins, rights officers) see the queue;
 * case notes are for the provider that wrote them and rights officers, never admins.
 */
@Policy()
export class ResponsePolicy {
  /** Students ask for help. */
  submit(user: User | null) {
    return hasAnyRole(user, ['student']);
  }

  /** The triage queue: admins and rights officers. */
  triage(user: User | null) {
    return isAdmin(user) || hasAnyRole(user, ['rights_officer']);
  }

  /** Every provider's case notes on a request. */
  readAllNotes(user: User | null) {
    return hasAnyRole(user, ['rights_officer']);
  }

  /** Provider portal: staff linked to a provider. */
  portal(user: User | null) {
    return hasAnyRole(user, STAFF_ROLES) && !!user?.providerId;
  }

  /** A student's own request. */
  own(user: User, request: AssistanceRequest) {
    return request.studentId === user.id;
  }

  /** A referral addressed to the user's provider. */
  handle(user: User, referral: Referral) {
    return this.portal(user) && referral.toProviderId === user.providerId;
  }
}
