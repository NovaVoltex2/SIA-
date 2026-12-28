import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import {
  CONVERSATION_CHANNELS,
  CONVERSATION_STATUSES,
  MESSAGE_KINDS,
  MESSAGE_ROLES,
  type ConversationChannel,
  type ConversationStatus,
  type GenerationRecord,
  type MessageKind,
  type MessageRole,
  type PendingApproval,
  type PendingConsent,
  type ProviderSuggestion,
} from './conversation.types.js';
import type { Citation } from '../knowledge/retrieval.service.js';

@Schema({ collection: 'conversations', timestamps: true })
export class ConversationEntity {
  @Prop({ type: String, required: true })
  studentId: string;

  @Prop({ type: String, enum: CONVERSATION_CHANNELS, required: true })
  channel: ConversationChannel;

  @Prop({ type: String, enum: CONVERSATION_STATUSES, required: true, default: 'open' })
  status: ConversationStatus;

  /** Encrypted: a title can say what the conversation is about. */
  @Prop({ type: String })
  titleEnc?: string;

  @Prop({ type: String, required: true })
  agentThreadId: string;

  @Prop({ type: MongooseSchema.Types.Mixed })
  pendingConsent?: PendingConsent;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  pendingApprovals: PendingApproval[];

  @Prop({ type: String })
  crisisRequestRef?: string;

  /** A turn in progress holds this lease, so two messages don't run the agent at once. */
  @Prop({ type: Date })
  lockedUntil?: Date;

  @Prop({ type: Date, required: true })
  lastMessageAt: Date;

  createdAt: Date;
  updatedAt: Date;
}
export const ConversationSchema = SchemaFactory.createForClass(ConversationEntity);
ConversationSchema.index({ studentId: 1, lastMessageAt: -1, _id: -1 });
ConversationSchema.index({ 'pendingApprovals.ref': 1 });
// One WhatsApp conversation per student (the chat on their phone is a single thread).
ConversationSchema.index({ studentId: 1, channel: 1 }, { unique: true, partialFilterExpression: { channel: 'whatsapp' } });

@Schema({ collection: 'conversation_messages', timestamps: { createdAt: true, updatedAt: false } })
export class ConversationMessageEntity {
  @Prop({ type: String, required: true })
  conversationId: string;

  @Prop({ type: String, enum: MESSAGE_ROLES, required: true })
  role: MessageRole;

  @Prop({ type: String, enum: MESSAGE_KINDS, required: true })
  kind: MessageKind;

  /** Encrypted (FieldEncryptionService), bound to the conversation id. */
  @Prop({ type: String, required: true })
  contentEnc: string;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  citations: Citation[];

  @Prop({ type: [MongooseSchema.Types.Mixed], default: undefined })
  providers?: ProviderSuggestion[];

  @Prop({ type: String })
  requestRef?: string;

  @Prop({ type: Boolean })
  redacted?: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed })
  generation?: GenerationRecord;

  createdAt: Date;
}
export const ConversationMessageSchema = SchemaFactory.createForClass(ConversationMessageEntity);
ConversationMessageSchema.index({ conversationId: 1, _id: 1 });
