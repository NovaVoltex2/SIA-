import { Policy } from '@nestjs/authorization';
import { hasAnyRole, isAdmin, STAFF_ROLES, type User } from '../users/user.types.js';

/**
 * Follow-ups: triage staff (admins and rights officers) see and manage every case's; provider
 * staff see the follow-ups of their own referral, on the cases they can see. Students have no
 * route: they only receive the reminders.
 */
@Policy()
export class FollowUpsPolicy {
  /** List, schedule and cancel on any case. */
  manage(user: User | null) {
    return isAdmin(user) || hasAnyRole(user, ['rights_officer']);
  }

  /** Provider portal: staff linked to a provider. */
  portal(user: User | null) {
    return hasAnyRole(user, STAFF_ROLES) && !!user?.providerId;
  }
}
