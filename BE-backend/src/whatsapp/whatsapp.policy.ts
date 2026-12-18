import { Policy } from '@nestjs/authorization';
import { hasAnyRole, type User } from '../users/user.types.js';

@Policy()
export class WhatsAppPolicy {
  /** Students link their own WhatsApp number to their account. */
  link(user: User | null) {
    return hasAnyRole(user, ['student']);
  }
}
