import { Policy } from '@nestjs/authorization';
import { hasAnyRole, isAdmin, type User } from '../users/user.types.js';

@Policy()
export class WhatsAppPolicy {
  /** Students link their own WhatsApp number to their account. */
  link(user: User | null) {
    return hasAnyRole(user, ['student']);
  }

  /** Admins and super admins re-pair SIA's number (`/admin/whatsapp/*`). */
  manage(user: User | null) {
    return isAdmin(user);
  }
}
