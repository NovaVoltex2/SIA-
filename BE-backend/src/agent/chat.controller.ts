import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Audited } from '../audit/audited.decorator.js';
import { ConversationsPolicy } from '../conversations/conversations.policy.js';
import {
  conversationConsentSchema,
  conversationListQuerySchema,
  createConversationSchema,
  messageListQuerySchema,
  sendMessageSchema,
  type ConversationConsentInput,
  type ConversationListQuery,
  type CreateConversationInput,
  type MessageListQuery,
  type SendMessageInput,
} from '../conversations/conversations.schemas.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { objectId } from '../users/users.schemas.js';
import type { User } from '../users/user.types.js';
import { AgentService, type ChatEvent } from './agent.service.js';

/** Web chat with the assistant (students). Someone else's conversation is a 404. */
@ApiTags('conversations (student)')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'Not a student' })
@ApiNotFoundResponse({ description: 'No such conversation of yours' })
@Can(ConversationsPolicy, 'chat')
@Controller('conversations')
export class ChatController {
  constructor(
    private readonly conversations: ConversationsService,
    private readonly agent: AgentService,
  ) {}

  @ApiOperation({ summary: 'Start a conversation with the assistant' })
  @Post()
  @ApiCreatedResponse({ description: 'The new conversation' })
  @Audited('conversation.created', { resourceType: 'conversation', idFromResult: 'id' })
  create(@CurrentUser() user: User, @Body({ schema: createConversationSchema }) body: CreateConversationInput) {
    return this.conversations.create(user, body);
  }

  @ApiOperation({ summary: 'List your conversations', description: 'Most recently active first.' })
  @Get()
  list(@CurrentUser() user: User, @Query({ schema: conversationListQuerySchema }) query: ConversationListQuery) {
    return this.conversations.list(user, query);
  }

  @ApiOperation({ summary: "Read a conversation's messages", description: 'Oldest first.' })
  @Get(':id/messages')
  @Audited('conversation.viewed', { resourceType: 'conversation', idParam: 'id' })
  messages(
    @CurrentUser() user: User,
    @Param('id', { schema: objectId }) id: string,
    @Query({ schema: messageListQuerySchema }) query: MessageListQuery,
  ) {
    return this.conversations.messages(user, id, query);
  }

  @ApiOperation({
    summary: 'Send the assistant a message',
    description:
      'Sends a message; the reply streams back as server-sent events: `meta`, `token` (text as it is ' +
      'written), then `done` with the stored message (its final text, citations, suggested providers) ' +
      'and the conversation, or `error` with a message telling the student how to reach a person. A ' +
      'crisis message gets emergency guidance and is escalated to staff.',
  })
  @Post(':id/messages')
  @HttpCode(200)
  @Header('Content-Type', 'text/event-stream; charset=utf-8')
  @Header('Cache-Control', 'no-cache, no-transform')
  @Header('X-Accel-Buffering', 'no')
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'Server-sent events: meta, token..., done | error' })
  @ApiConflictResponse({ description: 'The assistant is still answering in this conversation' })
  @Audited('conversation.message_sent', { resourceType: 'conversation', idParam: 'id' })
  async send(
    @CurrentUser() user: User,
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: sendMessageSchema }) body: SendMessageInput,
  ) {
    // Ownership and the turn lease are checked before the stream starts (normal 404 / 409).
    const started = await this.agent.startTurn(user, id, body.content);
    return toSse(this.agent.streamTurn(started));
  }

  @ApiOperation({
    summary: "Answer the assistant's offer to share a request",
    description: 'Accept with one of the suggested providers (`providerId`), or decline.',
  })
  @Post(':id/consent')
  @HttpCode(200)
  @ApiConflictResponse({ description: 'Not waiting for consent, or not one of the suggested services' })
  @Audited((call) => `conversation.consent_${(call.body as ConversationConsentInput).decision === 'accept' ? 'granted' : 'declined'}`, {
    resourceType: 'conversation',
    idParam: 'id',
  })
  consent(
    @CurrentUser() user: User,
    @Param('id', { schema: objectId }) id: string,
    @Body({ schema: conversationConsentSchema }) body: ConversationConsentInput,
  ) {
    return this.agent.consent(user, id, body);
  }
}

async function* toSse(events: AsyncIterable<ChatEvent>): AsyncGenerator<string> {
  for await (const { event, data } of events) {
    yield `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  }
}
