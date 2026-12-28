import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  AUDIENCES,
  FOLLOW_UP_STATUSES,
  FOLLOW_UP_TYPES,
  OUTCOMES,
  type FollowUpAudience,
  type FollowUpOutcome,
  type FollowUpStatus,
  type FollowUpType,
} from './follow-up.types.js';

@Schema({ _id: false })
export class FollowUpConditionEntity {
  @Prop({ type: String, enum: ['request', 'referral'], required: true })
  subject: 'request' | 'referral';

  @Prop({ type: String, required: true })
  status: string;

  @Prop({ type: Date, required: true })
  since: Date;
}
const FollowUpConditionSchema = SchemaFactory.createForClass(FollowUpConditionEntity);

@Schema({ collection: 'follow_ups', timestamps: true })
export class FollowUpEntity {
  @Prop({ type: String, required: true })
  requestId: string;

  @Prop({ type: String, required: true })
  ref: string;

  @Prop({ type: String })
  referralId?: string;

  @Prop({ type: String, enum: FOLLOW_UP_TYPES, required: true })
  type: FollowUpType;

  @Prop({ type: String, enum: AUDIENCES, required: true })
  audience: FollowUpAudience;

  @Prop({ type: Date, required: true })
  dueAt: Date;

  @Prop({ type: String, enum: FOLLOW_UP_STATUSES, required: true, default: 'scheduled' })
  status: FollowUpStatus;

  @Prop({ type: Number, required: true, default: 0, min: 0 })
  attempts: number;

  /** `system`, `agent` or a staff user id. */
  @Prop({ type: String, required: true })
  createdBy: string;

  @Prop({ type: Boolean, required: true })
  automatic: boolean;

  @Prop({ type: FollowUpConditionSchema })
  condition?: FollowUpConditionEntity;

  /** Staff note, encrypted (FieldEncryptionService), bound to the follow-up id. */
  @Prop({ type: String })
  noteEnc?: string;

  /** Held by an executor until then (a crashed one's claim lapses). */
  @Prop({ type: Date })
  claimedUntil?: Date;

  @Prop({ type: Date })
  executedAt?: Date;

  @Prop({ type: String, enum: OUTCOMES })
  outcome?: FollowUpOutcome;

  createdAt: Date;
  updatedAt: Date;
}
export const FollowUpSchema = SchemaFactory.createForClass(FollowUpEntity);
// The executor's scan: scheduled and due, oldest first.
FollowUpSchema.index({ status: 1, dueAt: 1 });
// A case's follow-ups (staff list, eager cancellation).
FollowUpSchema.index({ requestId: 1, dueAt: 1 });
FollowUpSchema.index({ referralId: 1, status: 1 }, { partialFilterExpression: { referralId: { $exists: true } } });
// The same automatic follow-up is never scheduled twice at once for a referral/request.
FollowUpSchema.index(
  { requestId: 1, referralId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'scheduled', automatic: true },
    name: 'one_scheduled_automatic_follow_up',
  },
);
