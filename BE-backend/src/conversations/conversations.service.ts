import { Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { User } from '../users/user.types.js';
import { ConversationEvents, type Conversation } from './conversation.types.js';
import { ConversationsPolicy } from './conversations.policy.js';
import { ConversationsRepository } from './conversations.repository.js';
import type { ConversationListQuery, CreateConversationInput, MessageListQuery } from './conversations.schemas.js';
import { conversationView, messageView } from './conversations.views.js';

/** A student's conversations with the assistant. Someone else's conversation is a 404. */
@Injectable()
export class ConversationsService {
  constructor(
    private readonly conversations: ConversationsRepository,
    private readonly authorization: AuthorizationService,
    private readonly events: EventEmitter2,
  ) {}

  async create(user: User, input: CreateConversationInput) {
    const conversation = await this.conversations.create({ studentId: user.id, channel: 'web', title: input.title });
    this.events.emit(ConversationEvents.created, { conversationId: conversation.id, studentId: user.id });
    return conversationView(conversation);
  }

  async list(user: User, query: ConversationListQuery) {
    const page = await this.conversations.listForStudent(user.id, query.limit, query.cursor);
    return { items: page.items.map(conversationView), nextCursor: page.nextCursor };
  }

  async get(user: User, id: string) {
    return conversationView(await this.own(user, id));
  }

  async messages(user: User, id: string, query: MessageListQuery) {
    const conversation = await this.own(user, id);
    const messages = await this.conversations.listMessages(conversation.id, query.limit, query.before);
    return {
      conversation: conversationView(conversation),
      items: messages.map(messageView),
      // Oldest first; pass the first id as `before` to load earlier messages.
      before: messages.length === query.limit ? messages[0].id : null,
    };
  }

  async own(user: User, id: string): Promise<Conversation> {
    const conversation = await this.conversations.findById(id);
    if (!conversation || !(await this.authorization.can(ConversationsPolicy, 'own', user, conversation))) {
      throw new NotFoundException('Conversation not found');
    }
    return conversation;
  }
}
