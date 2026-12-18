import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ConversationEntity,
  ConversationMessageEntity,
  ConversationMessageSchema,
  ConversationSchema,
} from './conversation.schema.js';
import { ConversationsPolicy } from './conversations.policy.js';
import { ConversationsRepository } from './conversations.repository.js';
import { ConversationsService } from './conversations.service.js';

/** Channel-agnostic conversations (web chat now, WhatsApp next); the routes live in AgentModule. */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ConversationEntity.name, schema: ConversationSchema },
      { name: ConversationMessageEntity.name, schema: ConversationMessageSchema },
    ]),
  ],
  providers: [ConversationsRepository, ConversationsService, ConversationsPolicy],
  exports: [ConversationsRepository, ConversationsService],
})
export class ConversationsModule {}
