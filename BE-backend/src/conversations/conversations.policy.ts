import { Policy } from '@nestjs/authorization';
import { hasAnyRole, type User } from '../users/user.types.js';
import type { Conversation } from './conversation.types.js';

/** Students chat with the assistant; a conversation is visible to its student only (others: 404). */
@Policy()
export class ConversationsPolicy {
  chat(user: User | null) {
    return hasAnyRole(user, ['student']);
  }

  own(user: User, conversation: Conversation) {
    return conversation.studentId === user.id;
  }
}
