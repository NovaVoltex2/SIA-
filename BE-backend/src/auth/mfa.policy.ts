import { Policy } from '@nestjs/authorization';
import { ADMIN_ROLES, hasAnyRole, STAFF_ROLES, type Role, type User } from '../users/user.types.js';

/** Roles that see many students' cases or manage accounts: a password alone isn't enough. */
export const MFA_REQUIRED_ROLES: readonly Role[] = ['rights_officer', ...ADMIN_ROLES];

@Policy()
export class MfaPolicy {
  /** Two-step login is for staff accounts. */
  use(user: User | null) {
    return hasAnyRole(user, [...STAFF_ROLES, ...ADMIN_ROLES]);
  }
}
