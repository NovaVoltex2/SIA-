import { Policy } from '@nestjs/authorization';
import { isSuperAdmin, type User } from '../users/user.types.js';

/** Managing AI providers, models and keys: it decides who processes student messages, so super_admins only. */
@Policy()
export class AiModelPolicy {
  manage(user: User | null) {
    return isSuperAdmin(user);
  }
}
