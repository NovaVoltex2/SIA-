import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import { AUDIT_OUTCOMES, type AuditMeta, type AuditOutcome } from './audit.types.js';

/**
 * `audit_logs`: append-only. No timestamps plugin (`at` is the time) and no TTL index
 * (see AUDIT_RETENTION_DAYS). In production the app's database user should only have
 * insert and find on this collection; the hooks below stop the app from changing entries.
 */
@Schema({ collection: 'audit_logs', versionKey: false })
export class AuditLogEntity {
  @Prop({ type: Date, required: true })
  at: Date;

  @Prop({ type: String, required: true })
  action: string;

  @Prop({ type: String, enum: AUDIT_OUTCOMES, required: true })
  outcome: AuditOutcome;

  @Prop({ type: String, default: null })
  actorId: string | null;

  @Prop({ type: [String], default: [] })
  actorRoles: string[];

  @Prop({ type: String })
  resourceType?: string;

  @Prop({ type: String })
  resourceId?: string;

  @Prop({ type: String })
  caseRef?: string;

  @Prop({ type: String })
  ip?: string;

  @Prop({ type: String })
  userAgent?: string;

  @Prop({ type: String })
  requestId?: string;

  @Prop({ type: MongooseSchema.Types.Mixed })
  meta?: AuditMeta;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLogEntity);
// Newest first, overall and per filter; `_id` breaks ties and is the page cursor.
AuditLogSchema.index({ at: -1, _id: -1 });
AuditLogSchema.index({ actorId: 1, at: -1, _id: -1 });
AuditLogSchema.index({ resourceType: 1, resourceId: 1, at: -1, _id: -1 });
AuditLogSchema.index({ caseRef: 1, at: -1, _id: -1 }, { sparse: true });
AuditLogSchema.index({ action: 1, at: -1, _id: -1 });

const APPEND_ONLY = () => {
  throw new Error('audit_logs is append-only');
};
for (const op of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
] as const) {
  AuditLogSchema.pre(op, APPEND_ONLY);
}
