import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import { WhatsAppMessageEntity } from './whatsapp.schema.js';
import {
  CLAIM_STALE_MS,
  type InboundReceipt,
  type OutboundKind,
  type StoredMedia,
  type WhatsAppMessage,
  type WhatsAppMessageStatus,
} from './whatsapp.types.js';

export interface NewInboundMessage {
  waMessageId: string;
  waId: string;
  chatJid: string;
  senderJid: string;
  text: string;
  sentAt: Date;
  media?: StoredMedia;
}

export interface NewOutboundMessage {
  waMessageId: string;
  waId: string;
  chatJid: string;
  studentId?: string;
  text: string;
  kind: OutboundKind;
  status: Extract<WhatsAppMessageStatus, 'sent' | 'send_failed'>;
}

type MessageRow = WhatsAppMessageEntity & { _id: { toString(): string } };

/** `whatsapp_messages`. Texts are encrypted here, bound to the provider message id. */
@Injectable()
export class WhatsAppMessagesRepository implements OnModuleInit {
  constructor(
    @InjectModel(WhatsAppMessageEntity.name) private readonly messages: Model<WhatsAppMessageEntity>,
    private readonly encryption: FieldEncryptionService,
  ) {}

  /** The unique `waMessageId` index is what makes webhook retries idempotent: it must exist. */
  async onModuleInit() {
    await this.messages.createIndexes();
  }

  /** Stores an inbound message once. A second delivery of the same id returns `duplicate`. */
  async insertInbound(data: NewInboundMessage): Promise<{ message: WhatsAppMessage; duplicate: boolean }> {
    const { text, ...rest } = data;
    try {
      const doc = await this.messages.create({
        ...rest,
        direction: 'inbound',
        status: 'received',
        textEnc: this.encrypt(text, data.waMessageId),
      });
      return { message: this.toMessage(doc.toObject() as MessageRow), duplicate: false };
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const existing = await this.messages.findOne({ waMessageId: data.waMessageId }).lean<MessageRow>();
      if (!existing) throw error;
      return { message: this.toMessage(existing), duplicate: true };
    }
  }

  async exists(waMessageId: string): Promise<boolean> {
    return !!(await this.messages.exists({ waMessageId }));
  }

  async insertOutbound(data: NewOutboundMessage): Promise<WhatsAppMessage> {
    const { text, ...rest } = data;
    const doc = await this.messages.create({
      ...rest,
      direction: 'outbound',
      sentAt: new Date(),
      textEnc: this.encrypt(text, data.waMessageId),
    });
    return this.toMessage(doc.toObject() as MessageRow);
  }

  async findById(id: string): Promise<WhatsAppMessage | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.messages.findById(id).lean<MessageRow>();
    return row ? this.toMessage(row) : null;
  }

  /**
   * Claims an inbound message for processing, so two copies of its queue job can't both reply:
   * only a `received` message, or one whose claim went stale, is returned.
   */
  async claimInbound(id: string, now = new Date()): Promise<WhatsAppMessage | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.messages
      .findOneAndUpdate(
        {
          _id: id,
          direction: 'inbound',
          $or: [
            { status: 'received' },
            { status: 'processing', claimedAt: { $lt: new Date(now.getTime() - CLAIM_STALE_MS) } },
          ],
        },
        { $set: { status: 'processing', claimedAt: now } },
        { returnDocument: 'after' },
      )
      .lean<MessageRow>();
    return row ? this.toMessage(row) : null;
  }

  /**
   * Inbound messages the sweeper should enqueue again (see `inboundSweepFilter`), oldest first,
   * with how many times each was already swept.
   */
  async findUnprocessed(
    cutoff: Date,
    limit: number,
    now = new Date(),
  ): Promise<{ id: string; sweepCount: number }[]> {
    const rows = await this.messages
      .find(inboundSweepFilter(cutoff, now))
      .sort({ createdAt: 1 })
      .limit(limit)
      .select({ _id: 1, sweepCount: 1 })
      .lean<{ _id: { toString(): string }; sweepCount?: number }[]>();
    return rows.map((row) => ({ id: row._id.toString(), sweepCount: row.sweepCount ?? 0 }));
  }

  /**
   * Counts one sweep of the message, conditionally on it still being unprocessed and on the
   * count it was read with (so two sweepers can't both count it). False when it moved on.
   */
  async recordSweep(id: string, seenCount: number, now = new Date()): Promise<boolean> {
    const result = await this.messages.updateOne(
      {
        _id: id,
        direction: 'inbound',
        status: { $in: ['received', 'processing'] },
        ...(seenCount ? { sweepCount: seenCount } : { sweepCount: { $exists: false } }),
      },
      { $set: { sweepCount: seenCount + 1, lastSweptAt: now } },
    );
    return result.modifiedCount === 1;
  }

  /** Gives up on a message the sweeper re-enqueued too often (only while still unprocessed). */
  async failUnprocessed(id: string): Promise<boolean> {
    const result = await this.messages.updateOne(
      { _id: id, direction: 'inbound', status: { $in: ['received', 'processing'] } },
      { $set: { status: 'failed', processedAt: new Date() } },
    );
    return result.modifiedCount === 1;
  }

  /** Gives a claimed message back (its job failed and will be retried). */
  async releaseInbound(id: string): Promise<void> {
    await this.messages.updateOne({ _id: id, status: 'processing' }, { $set: { status: 'received' } });
  }

  async markInbound(
    id: string,
    status: Extract<WhatsAppMessageStatus, 'processed' | 'failed'>,
    studentId?: string,
  ): Promise<void> {
    await this.messages.updateOne(
      { _id: id, direction: 'inbound' },
      { $set: { status, processedAt: new Date(), ...(studentId && { studentId }) } },
    );
  }

  /**
   * Read receipts for SIA's outbound messages. Delivered never overwrites read; ids that
   * aren't ours are ignored. Returns how many messages changed.
   */
  async applyReceipt(receipt: InboundReceipt): Promise<number> {
    const ids = { $in: receipt.messageIds };
    if (receipt.state === 'read') {
      const result = await this.messages.updateMany(
        { waMessageId: ids, direction: 'outbound', status: { $in: ['sent', 'delivered'] } },
        { $set: { status: 'read', readAt: receipt.at } },
      );
      return result.modifiedCount;
    }
    const result = await this.messages.updateMany(
      { waMessageId: ids, direction: 'outbound', status: 'sent' },
      { $set: { status: 'delivered', deliveredAt: receipt.at } },
    );
    return result.modifiedCount;
  }

  /** When SIA last sent this number a message of `kind` (onboarding throttle). */
  async lastOutbound(waId: string, kind: OutboundKind): Promise<Date | null> {
    const row = await this.messages
      .findOne({ waId, direction: 'outbound', kind, status: { $ne: 'send_failed' } })
      .sort({ createdAt: -1 })
      .select({ createdAt: 1 })
      .lean<{ createdAt: Date }>();
    return row?.createdAt ?? null;
  }

  private encrypt(text: string, waMessageId: string) {
    return this.encryption.encrypt(text, context(waMessageId));
  }

  private toMessage(row: MessageRow): WhatsAppMessage {
    const message: WhatsAppMessage = {
      id: row._id.toString(),
      direction: row.direction,
      waMessageId: row.waMessageId,
      waId: row.waId,
      chatJid: row.chatJid,
      text: this.encryption.decrypt(row.textEnc, context(row.waMessageId)),
      status: row.status,
      sentAt: row.sentAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.senderJid) message.senderJid = row.senderJid;
    if (row.studentId) message.studentId = row.studentId;
    if (row.media) message.media = { ...row.media };
    if (row.kind) message.kind = row.kind;
    if (row.deliveredAt) message.deliveredAt = row.deliveredAt;
    if (row.readAt) message.readAt = row.readAt;
    if (row.processedAt) message.processedAt = row.processedAt;
    return message;
  }
}

const context = (waMessageId: string) => `whatsapp:${waMessageId}`;

/**
 * What the inbound sweeper picks up: inbound messages still `received` (never enqueued, or the
 * job was lost) or `processing` under a stale claim (a crashed worker), that have waited since
 * before `cutoff`: created then and never swept, or last swept then (each sweep restarts the
 * wait, so a re-enqueued job gets its full chance before the next one).
 */
export function inboundSweepFilter(cutoff: Date, now = new Date()): QueryFilter<WhatsAppMessageEntity> {
  return {
    direction: 'inbound',
    $and: [
      {
        $or: [
          { status: 'received' },
          { status: 'processing', claimedAt: { $lt: new Date(now.getTime() - CLAIM_STALE_MS) } },
        ],
      },
      {
        $or: [
          { lastSweptAt: { $exists: false }, createdAt: { $lt: cutoff } },
          { lastSweptAt: { $lt: cutoff } },
        ],
      },
    ],
  };
}

function isDuplicateKey(error: unknown) {
  return typeof error === 'object' && error !== null && (error as { code?: number }).code === 11000;
}
