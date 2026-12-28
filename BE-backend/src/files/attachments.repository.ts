import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import { AttachmentEntity } from './attachment.schema.js';
import {
  PENDING_UPLOAD_TTL_MS,
  type Attachment,
  type AttachmentContentType,
  type AttachmentStatus,
} from './files.types.js';

export interface NewAttachment {
  requestId: string;
  ref: string;
  uploadedBy: string;
  objectKey: string;
  filename: string;
  contentType: AttachmentContentType;
  size: number;
}

type AttachmentRow = AttachmentEntity & { _id: { toString(): string } };

/** The `attachments` collection. File names are encrypted here, bound to the object key. */
@Injectable()
export class AttachmentsRepository implements OnModuleInit {
  constructor(
    @InjectModel(AttachmentEntity.name) private readonly attachments: Model<AttachmentEntity>,
    private readonly encryption: FieldEncryptionService,
  ) {}

  async onModuleInit() {
    await this.attachments.createIndexes();
  }

  /** Always starts as `pending`. */
  async create(data: NewAttachment): Promise<Attachment> {
    const { filename, ...rest } = data;
    const doc = await this.attachments.create({
      ...rest,
      status: 'pending',
      filenameEnc: this.encryption.encrypt(filename, data.objectKey),
    });
    return this.toAttachment(doc.toObject() as AttachmentRow);
  }

  async findById(id: string): Promise<Attachment | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.attachments.findById(id).lean<AttachmentRow>();
    return row ? this.toAttachment(row) : null;
  }

  /** Oldest first. */
  async listForRequest(requestId: string, statuses: readonly AttachmentStatus[]): Promise<Attachment[]> {
    const rows = await this.attachments
      .find({ requestId, status: { $in: [...statuses] } })
      .sort({ _id: 1 })
      .lean<AttachmentRow[]>();
    return rows.map((row) => this.toAttachment(row));
  }

  /** What counts toward the per-request limit: ready files and recent, unconfirmed uploads. */
  async countHeld(requestId: string, now = new Date()): Promise<number> {
    const filter: QueryFilter<AttachmentEntity> = {
      requestId,
      $or: [
        { status: 'ready' },
        { status: 'pending', createdAt: { $gt: new Date(now.getTime() - PENDING_UPLOAD_TTL_MS) } },
      ],
    };
    return this.attachments.countDocuments(filter);
  }

  /**
   * Moves the attachment only if it is still in one of `from`: of two concurrent changes, one
   * wins and the other gets null.
   */
  async transition(
    id: string,
    from: readonly AttachmentStatus[],
    to: AttachmentStatus,
    set: Partial<Pick<AttachmentEntity, 'rejectedReason' | 'readyAt' | 'deletedAt' | 'expiredAt'>> = {},
  ): Promise<Attachment | null> {
    const row = await this.attachments
      .findOneAndUpdate(
        { _id: id, status: { $in: [...from] } },
        { $set: { status: to, ...set } },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<AttachmentRow>();
    return row ? this.toAttachment(row) : null;
  }

  /**
   * Cleanup work, oldest first, at most `limit`: uploads still `pending` that were created before
   * `before`, and `expired` ones whose object delete hasn't succeeded yet.
   */
  async findExpirable(before: Date, limit: number): Promise<Attachment[]> {
    const rows = await this.attachments
      .find({
        $or: [
          { status: 'pending', createdAt: { $lt: before } },
          { status: 'expired', objectPurgedAt: { $exists: false } },
        ],
      })
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean<AttachmentRow[]>();
    return rows.map((row) => this.toAttachment(row));
  }

  /** Records that an expired upload's object is gone. */
  async markObjectPurged(id: string, at = new Date()) {
    await this.attachments.updateOne({ _id: id, status: 'expired' }, { $set: { objectPurgedAt: at } });
  }

  private toAttachment(row: AttachmentRow): Attachment {
    const attachment: Attachment = {
      id: row._id.toString(),
      requestId: row.requestId,
      ref: row.ref,
      uploadedBy: row.uploadedBy,
      objectKey: row.objectKey,
      filename: this.encryption.decrypt(row.filenameEnc, row.objectKey),
      contentType: row.contentType,
      size: row.size,
      status: row.status,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.rejectedReason) attachment.rejectedReason = row.rejectedReason;
    if (row.readyAt) attachment.readyAt = row.readyAt;
    if (row.deletedAt) attachment.deletedAt = row.deletedAt;
    if (row.expiredAt) attachment.expiredAt = row.expiredAt;
    return attachment;
  }
}
