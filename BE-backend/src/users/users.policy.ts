import { Policy } from '@nestjs/authorization';
import {
  ADMIN_ROLES,
  isAdmin,
  isSuperAdmin,
  type Role,
  type User,
} from './user.types.js';

/**
 * Who may manage accounts. No before() bypass: the rules below bind admins too
 * (nobody edits their own roles; only a super_admin touches admins).
 */
@Policy()
export class UserPolicy {
  /** Route check: the admin area for accounts. */
  manage(user: User | null) {
    return isAdmin(user);
  }

  /** Granting roles: admins grant staff roles; admin roles need a super_admin. */
  grant(user: User, roles: readonly Role[]) {
    if (!isAdmin(user)) return false;
    const grantsAdmin = roles.some((role) => (ADMIN_ROLES as readonly Role[]).includes(role));
    return grantsAdmin ? isSuperAdmin(user) : true;
  }

  /** Changing an account: never your own; an admin account only as a super_admin. */
  change(user: User, target: User) {
    if (!isAdmin(user) || user.id === target.id) return false;
    return isAdmin(target) ? isSuperAdmin(user) : true;
  }
}
