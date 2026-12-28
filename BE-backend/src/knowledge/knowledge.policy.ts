import { Policy } from '@nestjs/authorization';
import { isAdmin, type User } from '../users/user.types.js';

/** The knowledge base is managed by institution administrators (plan §1: admin manages knowledge). */
@Policy()
export class KnowledgePolicy {
  manage(user: User | null) {
    return isAdmin(user);
  }
}
