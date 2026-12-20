import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import {
  CHANNELS,
  LANGUAGES,
  NOTIFICATION_STATUSES,
  PRIORITIES,
  TEMPLATE_KEYS,
  type Channel,
  type Language,
  type NotificationData,
  type NotificationStatus,
  type Priority,
  type QuietHours,
  type TemplateKey,
} from './notification.types.js';

const DataSchema = new MongooseSchema<NotificationData>(
  // Empty for system templates (SYSTEM_TEMPLATE_KEYS), which are about no request.
  { ref: { type: String, default: '' } },
  { _id: false, strict: 'throw' },
);

@Schema({ collection: 'notifications', timestamps: true })
export class NotificationEntity {
  @Prop({ type: String, required: true })
  userId: string;

  @Prop({ type: String, enum: CHANNELS, required: true })
  channel: Channel;

  @Prop({ type: String, enum: TEMPLATE_KEYS, required: true })
  templateKey: TemplateKey;

  /** Non-sensitive only: the request ref (strict, so nothing else can be stored). */
  @Prop({ type: DataSchema, required: true })
  data: NotificationData;

  @Prop({ type: String, enum: PRIORITIES, required: true })
  priority: Priority;

  @Prop({ type: String, enum: NOTIFICATION_STATUSES, required: true })
  status: NotificationStatus;

  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  @Prop({ type: Date })
  readAt?: Date;

  @Prop({ type: Date })
  sentAt?: Date;

  @Prop({ type: String })
  lastError?: string;

  /** Quiet hours: not delivered before this. */
  @Prop({ type: Date })
  notBefore?: Date;

  /** Last time a delivery message was sent to SQS for this row (the sweeper's clock). */
  @Prop({ type: Date })
  enqueuedAt?: Date;

  /** A worker is delivering it until then; another copy of the message leaves it alone. */
  @Prop({ type: Date })
  lockedUntil?: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(NotificationEntity);
// The inbox: a user's in-app rows, newest first, and the unread count. (A partial index on
// unread rows isn't possible: partial indexes don't support `$exists: false`.)
NotificationSchema.index({ userId: 1, channel: 1, _id: -1 });
// The sweeper: pending rows by age.
NotificationSchema.index({ status: 1, enqueuedAt: 1 }, { partialFilterExpression: { status: 'pending' } });

const QuietHoursSchema = new MongooseSchema<QuietHours>(
  {
    start: { type: String, required: true },
    end: { type: String, required: true },
    timeZone: { type: String, required: true },
  },
  { _id: false },
);

@Schema({ collection: 'notification_prefs', timestamps: true })
export class NotificationPrefsEntity {
  @Prop({ type: String, required: true, unique: true })
  userId: string;

  @Prop({ type: String, enum: LANGUAGES, required: true, default: 'en' })
  language: Language;

  @Prop({ type: [String], enum: CHANNELS, required: true })
  defaultChannels: Channel[];

  /** templateKey → channels. */
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  events: Partial<Record<TemplateKey, Channel[]>>;

  @Prop({ type: QuietHoursSchema })
  quietHours?: QuietHours;

  @Prop({ type: String })
  phone?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const NotificationPrefsSchema = SchemaFactory.createForClass(NotificationPrefsEntity);
