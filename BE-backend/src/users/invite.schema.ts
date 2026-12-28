import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { INVITE_STATUSES, type InviteStatus } from './invite.types.js';
import { ROLES, type Role } from './user.types.js';

@Schema({ collection: 'user_invites', timestamps: true })
export class UserInviteEntity {
  @Prop({ type: String, required: true, lowercase: true, trim: true })
  email: string;

  @Prop({ type: [String], enum: ROLES, required: true })
  roles: Role[];

  @Prop({ type: String })
  providerId?: string;

  @Prop({ type: String, required: true })
  invitedBy: string;

  /** SHA-256 of the token's secret part (invite-token.ts). Never the token. Not selected by default. */
  @Prop({ type: String, required: true, select: false })
  tokenHash: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: String, enum: INVITE_STATUSES, required: true, default: 'pending' })
  status: InviteStatus;

  @Prop({ type: Date })
  resentAt?: Date;

  @Prop({ type: Date })
  acceptedAt?: Date;

  @Prop({ type: String })
  acceptedUserId?: string;

  @Prop({ type: Date })
  revokedAt?: Date;

  @Prop({ type: String })
  revokedBy?: string;

  createdAt: Date;
  updatedAt: Date;
}
export const UserInviteSchema = SchemaFactory.createForClass(UserInviteEntity);
/** One pending invite per email. */
UserInviteSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
/** The admin list: pending ones, newest first. */
UserInviteSchema.index({ status: 1, _id: -1 });
