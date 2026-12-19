import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import { ConversationEntity, ConversationMessageEntity } from './conversation.schema.js';
import type {
  Conversation,
  ConversationChannel,
  ConversationMessage,
  PendingApproval,
  PendingConsent,
} from './conversation.types.js';

export type NewMessage = Omit<ConversationMessage, 'id' | 'createdAt' | 'citations'> & {
  citations?: ConversationMessage['citations'];
};

type ConversationRow = ConversationEntity & { _id: { toString(): string } };
type MessageRow = ConversationMessageEntity & { _id: { toString(): string } };

/** `conversations` and `conversation_messages`. Message text and titles are encrypted here. */
@Injectable()
export class ConversationsRepository implements OnModuleInit {
  constructor(
    @InjectModel(ConversationEntity.name) private readonly conversations: Model<ConversationEntity>,
    @InjectModel(ConversationMessageEntity.name) private readonly messages: Model<ConversationMessageEntity>,
    private readonly encryption: FieldEncryptionService,
  ) {}

  async onModuleInit() {
    await Promise.all([this.conversations.createIndexes(), this.messages.createIndexes()]);
  }

  async create(data: { studentId: string; channel: ConversationChannel; title?: string }): Promise<Conversation> {
    const doc = new this.conversations({
      studentId: data.studentId,
      channel: data.channel,
      status: 'open',
      agentThreadId: randomUUID(),
      lastMessageAt: new Date(),
    });
    if (data.title) doc.titleEnc = this.encryption.encrypt(data.title, doc._id.toString());
    await doc.save();
    return this.toConversation(doc.toObject() as ConversationRow);
  }

  /** The student's conversation on a single-thread channel (WhatsApp), created on first use. */
  async findOrCreateForChannel(studentId: string, channel: Exclude<ConversationChannel, 'web'>): Promise<Conversation> {
    const now = new Date();
    try {
      const row = await this.conversations
        .findOneAndUpdate(
          { studentId, channel },
          { $setOnInsert: { studentId, channel, status: 'open', agentThreadId: randomUUID(), pendingApprovals: [], lastMessageAt: now } },
          { upsert: true, returnDocument: 'after' },
        )
        .lean<ConversationRow>();
      return this.toConversation(row!);
    } catch (error) {
      // Two first messages at once: the other one created it.
      if ((error as { code?: number }).code !== 11000) throw error;
      const row = await this.conversations.findOne({ studentId, channel }).lean<ConversationRow>();
      return this.toConversation(row!);
    }
  }

  async findById(id: string): Promise<Conversation | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.conversations.findById(id).lean<ConversationRow>();
    return row ? this.toConversation(row) : null;
  }

  /** Most recently active first, paged by `lastMessageAt` then id. */
  async listForStudent(studentId: string, limit: number, cursor?: string) {
    const filter: QueryFilter<ConversationEntity> = { studentId };
    if (cursor && isValidObjectId(cursor)) {
      const after = await this.conversations.findById(cursor, { lastMessageAt: 1 }).lean<ConversationRow>();
      if (after) {
        filter.$or = [
          { lastMessageAt: { $lt: after.lastMessageAt } },
          { lastMessageAt: after.lastMessageAt, _id: { $lt: cursor } },
        ];
      }
    }
    const rows = await this.conversations
      .find(filter)
      .sort({ lastMessageAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<ConversationRow[]>();
    const page = rows.slice(0, limit);
    return {
      items: page.map((row) => this.toConversation(row)),
      nextCursor: rows.length > limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  /** Takes the turn lease; null when another turn holds it. */
  async claimTurn(id: string, leaseMs: number, now = new Date()): Promise<Conversation | null> {
    const row = await this.conversations
      .findOneAndUpdate(
        { _id: id, $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lt: now } }] },
        { $set: { lockedUntil: new Date(now.getTime() + leaseMs) } },
        { returnDocument: 'after' },
      )
      .lean<ConversationRow>();
    return row ? this.toConversation(row) : null;
  }

  async releaseTurn(id: string): Promise<void> {
    await this.conversations.updateOne({ _id: id }, { $unset: { lockedUntil: '' } });
  }

  async setPendingConsent(id: string, pending: PendingConsent | null): Promise<void> {
    await this.conversations.updateOne(
      { _id: id },
      pending ? { $set: { pendingConsent: pending } } : { $unset: { pendingConsent: '' } },
    );
  }

  /** Parks a staff approval on its thread and gives the conversation a fresh thread. */
  async parkApproval(id: string, approval: PendingApproval): Promise<void> {
    await this.conversations.updateOne(
      { _id: id },
      { $push: { pendingApprovals: approval }, $set: { agentThreadId: randomUUID() } },
    );
  }

  /** A fresh agent thread (after a failed run, so the next turn starts clean). */
  async rotateThread(id: string): Promise<void> {
    await this.conversations.updateOne({ _id: id }, { $set: { agentThreadId: randomUUID() }, $unset: { pendingConsent: '' } });
  }

  /** Removes the approval for `ref` and returns it with its conversation; null if none (already decided). */
  async takeApproval(ref: string): Promise<{ conversation: Conversation; approval: PendingApproval } | null> {
    const before = await this.conversations
      .findOneAndUpdate({ 'pendingApprovals.ref': ref }, { $pull: { pendingApprovals: { ref } } }, { returnDocument: 'before' })
      .lean<ConversationRow>();
    if (!before) return null;
    const approval = before.pendingApprovals.find((item) => item.ref === ref)!;
    const conversation = this.toConversation(before);
    conversation.pendingApprovals = conversation.pendingApprovals.filter((item) => item.ref !== ref);
    return { conversation, approval };
  }

  /** Puts an approval back (its resume failed), so staff can try again. */
  async restoreApproval(id: string, approval: PendingApproval): Promise<void> {
    await this.conversations.updateOne({ _id: id }, { $push: { pendingApprovals: approval } });
  }

  async listPendingApprovals(limit: number): Promise<{ conversationId: string; approval: PendingApproval }[]> {
    const rows = await this.conversations
      .find({ 'pendingApprovals.0': { $exists: true } }, { pendingApprovals: 1 })
      .limit(limit)
      .lean<ConversationRow[]>();
    return rows
      .flatMap((row) => row.pendingApprovals.map((approval) => ({ conversationId: row._id.toString(), approval })))
      .sort((a, b) => new Date(a.approval.requestedAt).getTime() - new Date(b.approval.requestedAt).getTime());
  }

  /** Records the crisis request, only if none was recorded yet; false when one already was. */
  async setCrisisRequest(id: string, ref: string): Promise<boolean> {
    const result = await this.conversations.updateOne(
      { _id: id, crisisRequestRef: { $exists: false } },
      { $set: { crisisRequestRef: ref } },
    );
    return result.modifiedCount === 1;
  }

  async addMessage(data: NewMessage): Promise<ConversationMessage> {
    const { content, ...rest } = data;
    const doc = await this.messages.create({
      ...rest,
      citations: data.citations ?? [],
      contentEnc: this.encryption.encrypt(content, data.conversationId),
    });
    await this.conversations.updateOne({ _id: data.conversationId }, { $set: { lastMessageAt: doc.createdAt } });
    return this.toMessage(doc.toObject() as MessageRow);
  }

  async findMessage(id: string): Promise<ConversationMessage | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.messages.findById(id).lean<MessageRow>();
    return row ? this.toMessage(row) : null;
  }

  /** Oldest first; `before` pages backwards (the latest `limit` messages before that id). */
  async listMessages(conversationId: string, limit: number, before?: string): Promise<ConversationMessage[]> {
    const filter: QueryFilter<ConversationMessageEntity> = { conversationId };
    if (before && isValidObjectId(before)) filter._id = { $lt: before };
    const rows = await this.messages.find(filter).sort({ _id: -1 }).limit(limit).lean<MessageRow[]>();
    return rows.reverse().map((row) => this.toMessage(row));
  }

  private toConversation(row: ConversationRow): Conversation {
    const id = row._id.toString();
    const conversation: Conversation = {
      id,
      studentId: row.studentId,
      channel: row.channel,
      status: row.status,
      agentThreadId: row.agentThreadId,
      pendingApprovals: row.pendingApprovals ?? [],
      lastMessageAt: row.lastMessageAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.titleEnc) conversation.title = this.encryption.decrypt(row.titleEnc, id);
    if (row.pendingConsent) conversation.pendingConsent = row.pendingConsent;
    if (row.crisisRequestRef) conversation.crisisRequestRef = row.crisisRequestRef;
    return conversation;
  }

  private toMessage(row: MessageRow): ConversationMessage {
    const message: ConversationMessage = {
      id: row._id.toString(),
      conversationId: row.conversationId,
      role: row.role,
      kind: row.kind,
      content: this.encryption.decrypt(row.contentEnc, row.conversationId),
      citations: row.citations ?? [],
      createdAt: row.createdAt,
    };
    if (row.providers) message.providers = row.providers;
    if (row.requestRef) message.requestRef = row.requestRef;
    if (row.redacted !== undefined) message.redacted = row.redacted;
    if (row.generation) message.generation = row.generation;
    return message;
  }
}
