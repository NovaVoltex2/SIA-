import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  ATTACHMENT_CONTENT_TYPES,
  ATTACHMENT_STATUSES,
  type AttachmentContentType,
  type AttachmentStatus,
} from './files.types.js';

@Schema({ collection: 'attachments', timestamps: true })
export class AttachmentEntity {
  @Prop({ type: String, required: true })
  requestId: string;

  @Prop({ type: String, required: true })
  ref: string;

  @Prop({ type: String, required: true })
  uploadedBy: string;

  @Prop({ type: String, required: true, unique: true })
  objectKey: string;

  /** Encrypted (FieldEncryptionService), bound to the object key. */
  @Prop({ type: String, required: true })
  filenameEnc: string;

  @Prop({ type: String, enum: ATTACHMENT_CONTENT_TYPES, required: true })
  contentType: AttachmentContentType;

  @Prop({ type: Number, required: true, min: 1 })
  size: number;

  @Prop({ type: String, enum: ATTACHMENT_STATUSES, required: true })
  status: AttachmentStatus;

  @Prop({ type: String })
  rejectedReason?: string;

  @Prop({ type: Date })
  readyAt?: Date;

  @Prop({ type: Date })
  deletedAt?: Date;

  /** When the cleanup job expired this pending upload. */
  @Prop({ type: Date })
  expiredAt?: Date;

  /**
   * Set once the cleanup job deleted the object of an expired upload. Missing on an `expired`
   * row: the delete failed and the next run tries again.
   */
  @Prop({ type: Date })
  objectPurgedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
export const AttachmentSchema = SchemaFactory.createForClass(AttachmentEntity);
AttachmentSchema.index({ requestId: 1, status: 1, _id: 1 });
/** The cleanup job's scan: stale pending uploads, oldest first. */
AttachmentSchema.index({ status: 1, createdAt: 1 });
