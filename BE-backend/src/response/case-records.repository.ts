import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import {
  CaseNoteEntity,
  ConsentEntity,
  MessageEntity,
} from './response.schema.js';
import type {
  CaseNote,
  CaseNoteType,
  Consent,
  ConsentScope,
  ReferralMessage,
} from './response.types.js';

type Row<T> = T & { _id: { toString(): string } };

/** Consents, case notes and referral messages: the records attached to a case. */
@Injectable()
export class CaseRecordsRepository implements OnModuleInit {
  constructor(
    @InjectModel(ConsentEntity.name) private readonly consents: Model<ConsentEntity>,
    @InjectModel(CaseNoteEntity.name) private readonly notes: Model<CaseNoteEntity>,
    @InjectModel(MessageEntity.name) private readonly messages: Model<MessageEntity>,
    private readonly encryption: FieldEncryptionService,
  ) {}

  async onModuleInit() {
    await Promise.all([
      this.consents.createIndexes(),
      this.notes.createIndexes(),
      this.messages.createIndexes(),
    ]);
  }

  // ── Consents ────────────────────────────────────────────────────────────────

  async createConsent(data: Omit<Consent, 'id' | 'grantedAt' | 'revokedAt'>): Promise<Consent> {
    const doc = await this.consents.create(data);
    return toConsent(doc.toObject() as Row<ConsentEntity>);
  }

  async findConsent(id: string): Promise<Consent | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.consents.findById(id).lean<Row<ConsentEntity>>();
    return row ? toConsent(row) : null;
  }

  async listConsents(requestId: string): Promise<Consent[]> {
    const rows = await this.consents.find({ requestId }).sort({ _id: 1 }).lean<Row<ConsentEntity>[]>();
    return rows.map(toConsent);
  }

  /** Revokes once; false if it was already revoked. */
  async revokeConsent(id: string, at = new Date()): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    const result = await this.consents.updateOne(
      { _id: id, revokedAt: { $exists: false } },
      { $set: { revokedAt: at } },
    );
    return result.modifiedCount === 1;
  }

  async revokeConsentsForRequest(requestId: string, at = new Date()) {
    await this.consents.updateMany(
      { requestId, revokedAt: { $exists: false } },
      { $set: { revokedAt: at } },
    );
  }

  // ── Case notes ──────────────────────────────────────────────────────────────

  async addNote(data: {
    requestId: string;
    providerId: string;
    authorId: string;
    type: CaseNoteType;
    body: string;
  }): Promise<CaseNote> {
    const { body, ...rest } = data;
    const doc = await this.notes.create({
      ...rest,
      bodyEnc: this.encryption.encrypt(body, `note:${data.requestId}`),
    });
    return this.toNote(doc.toObject() as Row<CaseNoteEntity>);
  }

  /** Oldest first. Without `providerId`: every provider's notes (rights officers). */
  async listNotes(requestId: string, providerId?: string): Promise<CaseNote[]> {
    const filter: QueryFilter<CaseNoteEntity> = { requestId };
    if (providerId) filter.providerId = providerId;
    const rows = await this.notes.find(filter).sort({ _id: 1 }).lean<Row<CaseNoteEntity>[]>();
    return rows.map((row) => this.toNote(row));
  }

  // ── Messages ────────────────────────────────────────────────────────────────

  async addMessage(data: Omit<ReferralMessage, 'id' | 'createdAt'>): Promise<ReferralMessage> {
    const { body, ...rest } = data;
    const doc = await this.messages.create({
      ...rest,
      bodyEnc: this.encryption.encrypt(body, `message:${data.referralId}`),
    });
    return this.toMessage(doc.toObject() as Row<MessageEntity>);
  }

  async listMessages(referralId: string): Promise<ReferralMessage[]> {
    const rows = await this.messages
      .find({ referralId })
      .sort({ _id: 1 })
      .limit(500)
      .lean<Row<MessageEntity>[]>();
    return rows.map((row) => this.toMessage(row));
  }

  private toNote(row: Row<CaseNoteEntity>): CaseNote {
    return {
      id: row._id.toString(),
      requestId: row.requestId,
      providerId: row.providerId,
      authorId: row.authorId,
      type: row.type,
      body: this.encryption.decrypt(row.bodyEnc, `note:${row.requestId}`),
      createdAt: row.createdAt,
    };
  }

  private toMessage(row: Row<MessageEntity>): ReferralMessage {
    return {
      id: row._id.toString(),
      referralId: row.referralId,
      requestId: row.requestId,
      authorId: row.authorId,
      from: row.from,
      body: this.encryption.decrypt(row.bodyEnc, `message:${row.referralId}`),
      createdAt: row.createdAt,
    };
  }
}

function toConsent(row: Row<ConsentEntity>): Consent {
  const consent: Consent = {
    id: row._id.toString(),
    studentId: row.studentId,
    requestId: row.requestId,
    referralId: row.referralId,
    providerId: row.providerId,
    scopes: [...row.scopes] as ConsentScope[],
    channel: row.channel,
    textVersion: row.textVersion,
    grantedAt: row.grantedAt,
  };
  if (row.revokedAt) consent.revokedAt = row.revokedAt;
  return consent;
}
