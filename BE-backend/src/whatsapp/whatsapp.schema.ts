import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import {
  OUTBOUND_KINDS,
  WHATSAPP_DIRECTIONS,
  WHATSAPP_MESSAGE_STATUSES,
  type OutboundKind,
  type StoredMedia,
  type WhatsAppDirection,
  type WhatsAppMessageStatus,
} from './whatsapp.types.js';

const StoredMediaSchema = new MongooseSchema<StoredMedia>(
  {
    objectKey: { type: String },
    contentType: { type: String, required: true },
    size: { type: Number, required: true },
    status: { type: String, enum: ['stored', 'rejected'], required: true },
    rejectedReason: { type: String },
  },
  { _id: false },
);

/** Every WhatsApp message in and out. The text is encrypted, bound to the provider id. */
@Schema({ collection: 'whatsapp_messages', timestamps: true })
export class WhatsAppMessageEntity {
  @Prop({ type: String, enum: WHATSAPP_DIRECTIONS, required: true })
  direction: WhatsAppDirection;

  /** Provider message id; unique, so a webhook delivered twice is stored once. */
  @Prop({ type: String, required: true, unique: true })
  waMessageId: string;

  @Prop({ type: String, required: true })
  waId: string;

  @Prop({ type: String, required: true })
  chatJid: string;

  @Prop({ type: String })
  senderJid?: string;

  @Prop({ type: String, index: true })
  studentId?: string;

  @Prop({ type: String, required: true })
  textEnc: string;

  @Prop({ type: StoredMediaSchema })
  media?: StoredMedia;

  @Prop({ type: String, enum: OUTBOUND_KINDS })
  kind?: OutboundKind;

  @Prop({ type: String, enum: WHATSAPP_MESSAGE_STATUSES, required: true })
  status: WhatsAppMessageStatus;

  @Prop({ type: Date, required: true })
  sentAt: Date;

  @Prop({ type: Date })
  deliveredAt?: Date;

  @Prop({ type: Date })
  readAt?: Date;

  @Prop({ type: Date })
  processedAt?: Date;

  @Prop({ type: Date })
  claimedAt?: Date;

  /** Inbound: how many times the sweeper re-enqueued it, and when last (MAX_INBOUND_SWEEPS). */
  @Prop({ type: Number })
  sweepCount?: number;

  @Prop({ type: Date })
  lastSweptAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
export const WhatsAppMessageSchema = SchemaFactory.createForClass(WhatsAppMessageEntity);
/** A number's history, newest first (onboarding throttle, later the conversation view). */
WhatsAppMessageSchema.index({ waId: 1, direction: 1, createdAt: -1 });
/** The inbound sweeper's scan: unprocessed inbound messages, oldest first. */
WhatsAppMessageSchema.index(
  { status: 1, createdAt: 1 },
  { partialFilterExpression: { direction: 'inbound' } },
);

/**
 * Outbound rate-limit counters (`WhatsAppRateLimiter`): one document per key and minute,
 * shared by every instance, removed by TTL. Keys are `global` or `to:<sha256 of the number>`.
 */
@Schema({ collection: 'whatsapp_rate_counters', timestamps: false, versionKey: false })
export class WhatsAppRateCounterEntity {
  /** `<key>:<window start ms>`. */
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: Number, required: true, default: 0 })
  count: number;

  @Prop({ type: Date, required: true, expires: 0 })
  expiresAt: Date;
}
export const WhatsAppRateCounterSchema = SchemaFactory.createForClass(WhatsAppRateCounterEntity);

/** One-time codes a student asks for in the web app to link their WhatsApp number. */
@Schema({ collection: 'whatsapp_link_codes', timestamps: true })
export class WhatsAppLinkCodeEntity {
  @Prop({ type: String, required: true, index: true })
  userId: string;

  /** HMAC-SHA256 of the code under a key derived from DATA_ENCRYPTION_KEY; never the code. */
  @Prop({ type: String, required: true, unique: true })
  codeHash: string;

  /** MongoDB's TTL monitor removes the code after this (within about a minute). */
  @Prop({ type: Date, required: true, expires: 0 })
  expiresAt: Date;

  createdAt: Date;
}
export const WhatsAppLinkCodeSchema = SchemaFactory.createForClass(WhatsAppLinkCodeEntity);

/** Wrong `LINK` codes per number, to stop guessing (removed by TTL after the window). */
@Schema({ collection: 'whatsapp_link_failures', timestamps: false })
export class WhatsAppLinkFailureEntity {
  @Prop({ type: String, required: true, index: true })
  waId: string;

  @Prop({ type: Date, required: true, expires: 0 })
  expiresAt: Date;
}
export const WhatsAppLinkFailureSchema = SchemaFactory.createForClass(WhatsAppLinkFailureEntity);
