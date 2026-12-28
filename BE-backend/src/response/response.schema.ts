import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import { URGENCIES, type Urgency } from '../network/network.types.js';
import {
  ACTIVE_REFERRAL_STATUSES,
  CASE_NOTE_TYPES,
  CONSENT_SCOPES,
  REFERRAL_STATUSES,
  REQUEST_STATUSES,
  type CaseNoteType,
  type ConsentScope,
  type HistoryEntry,
  type ReferralStatus,
  type RequestStatus,
} from './response.types.js';

const HistorySchema = new MongooseSchema<HistoryEntry>(
  {
    status: { type: String, required: true },
    by: { type: String, required: true },
    at: { type: Date, required: true },
    note: { type: String },
  },
  { _id: false },
);

@Schema({ collection: 'assistance_requests', timestamps: true })
export class RequestEntity {
  @Prop({ type: String, required: true, unique: true })
  ref: string;

  @Prop({ type: String, required: true })
  studentId: string;

  @Prop({ type: String, required: true })
  category: string;

  @Prop({ type: String, enum: URGENCIES, required: true })
  urgency: Urgency;

  @Prop({ type: String, enum: REQUEST_STATUSES, required: true })
  status: RequestStatus;

  @Prop({ type: String, required: true, trim: true })
  title: string;

  /** Encrypted (FieldEncryptionService), bound to the request ref. */
  @Prop({ type: String, required: true })
  descriptionEnc: string;

  @Prop({ type: String })
  summary?: string;

  /** Set when the assistant filed the request from a conversation (Phase 3). */
  @Prop({ type: String })
  conversationId?: string;

  @Prop({ type: String })
  assignedProviderId?: string;

  @Prop({ type: [HistorySchema], default: [] })
  history: HistoryEntry[];

  @Prop({ type: Date })
  escalatedAt?: Date;

  @Prop({ type: Date })
  closedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
export const RequestSchema = SchemaFactory.createForClass(RequestEntity);
RequestSchema.index({ studentId: 1, _id: -1 });
RequestSchema.index({ status: 1, urgency: 1, _id: -1 });
// Insights: requests submitted in a date range, optionally in one category.
RequestSchema.index({ createdAt: 1, category: 1 });

@Schema({ collection: 'referrals', timestamps: true })
export class ReferralEntity {
  @Prop({ type: String, required: true })
  requestId: string;

  @Prop({ type: String, required: true })
  studentId: string;

  @Prop({ type: String, required: true })
  toProviderId: string;

  @Prop({ type: String })
  fromProviderId?: string;

  @Prop({ type: String, enum: REFERRAL_STATUSES, required: true })
  status: ReferralStatus;

  @Prop({ type: String })
  consentId?: string;

  @Prop({ type: [HistorySchema], default: [] })
  history: HistoryEntry[];

  @Prop({ type: Date })
  sentAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
export const ReferralSchema = SchemaFactory.createForClass(ReferralEntity);
// One active referral per request, even under concurrent requests.
ReferralSchema.index(
  { requestId: 1 },
  {
    unique: true,
    name: 'one_active_referral_per_request',
    partialFilterExpression: { status: { $in: [...ACTIVE_REFERRAL_STATUSES] } },
  },
);
ReferralSchema.index({ requestId: 1, _id: 1 });
ReferralSchema.index({ toProviderId: 1, status: 1, _id: -1 });
// Insights: referrals proposed in a date range.
ReferralSchema.index({ createdAt: 1 });

@Schema({ collection: 'consents', timestamps: { createdAt: 'grantedAt', updatedAt: false } })
export class ConsentEntity {
  @Prop({ type: String, required: true })
  studentId: string;

  @Prop({ type: String, required: true })
  requestId: string;

  @Prop({ type: String, required: true })
  referralId: string;

  @Prop({ type: String, required: true })
  providerId: string;

  @Prop({ type: [String], enum: CONSENT_SCOPES, required: true })
  scopes: ConsentScope[];

  @Prop({ type: String, enum: ['web', 'whatsapp'], required: true })
  channel: 'web' | 'whatsapp';

  @Prop({ type: String, required: true })
  textVersion: string;

  @Prop({ type: Date })
  revokedAt?: Date;

  grantedAt: Date;
}
export const ConsentSchema = SchemaFactory.createForClass(ConsentEntity);
ConsentSchema.index({ requestId: 1 });
ConsentSchema.index({ referralId: 1 });

@Schema({ collection: 'case_notes', timestamps: { createdAt: true, updatedAt: false } })
export class CaseNoteEntity {
  @Prop({ type: String, required: true })
  requestId: string;

  @Prop({ type: String, required: true })
  providerId: string;

  @Prop({ type: String, required: true })
  authorId: string;

  @Prop({ type: String, enum: CASE_NOTE_TYPES, required: true })
  type: CaseNoteType;

  /** Encrypted, bound to the request id. */
  @Prop({ type: String, required: true })
  bodyEnc: string;

  createdAt: Date;
}
export const CaseNoteSchema = SchemaFactory.createForClass(CaseNoteEntity);
CaseNoteSchema.index({ requestId: 1, _id: 1 });

@Schema({ collection: 'referral_messages', timestamps: { createdAt: true, updatedAt: false } })
export class MessageEntity {
  @Prop({ type: String, required: true })
  referralId: string;

  @Prop({ type: String, required: true })
  requestId: string;

  @Prop({ type: String, required: true })
  authorId: string;

  @Prop({ type: String, enum: ['student', 'provider'], required: true })
  from: 'student' | 'provider';

  /** Encrypted, bound to the referral id. */
  @Prop({ type: String, required: true })
  bodyEnc: string;

  createdAt: Date;
}
export const MessageSchema = SchemaFactory.createForClass(MessageEntity);
MessageSchema.index({ referralId: 1, _id: 1 });
