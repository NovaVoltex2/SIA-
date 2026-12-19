import { Policy } from '@nestjs/authorization';
import { isSuperAdmin, type User } from '../users/user.types.js';

/**
 * Reading the audit trail: super_admins only. Admins are themselves audited (triage, account and
 * directory changes), so the people being reviewed don't read or page through their own review.
 */
@Policy()
export class AuditPolicy {
  read(user: User | null) {
    return isSuperAdmin(user);
  }
}
