import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types, type QueryFilter } from 'mongoose';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import { FollowUpEntity } from './follow-up.schema.js';
import type {
  FollowUp,
  FollowUpAudience,
  FollowUpCondition,
  FollowUpOutcome,
  FollowUpType,
} from './follow-up.types.js';

export interface NewFollowUp {
  requestId: string;
  ref: string;
  referralId?: string;
  type: FollowUpType;
  audience: FollowUpAudience;
  dueAt: Date;
  createdBy: string;
  automatic: boolean;
  condition?: FollowUpCondition;
  note?: string;
}

type FollowUpRow = FollowUpEntity & { _id: Types.ObjectId };

const noteContext = (id: string) => `follow_up:${id}`;

/**
 * The `follow_ups` collection. Staff notes are encrypted here, bound to the follow-up id.
 * Status changes are conditional on the current status (and, for the executor, on its claim),
 * so two instances never both act on one follow-up.
 */
@Injectable()
export class FollowUpsRepository implements OnModuleInit {
  constructor(
    @InjectModel(FollowUpEntity.name) private readonly followUps: Model<FollowUpEntity>,
    private readonly encryption: FieldEncryptionService,
  ) {}

  async onModuleInit() {
    await this.followUps.createIndexes();
  }

  /** Null when the same automatic follow-up is already scheduled (unique partial index). */
  async create(data: NewFollowUp): Promise<FollowUp | null> {
    const { note, ...rest } = data;
    const _id = new Types.ObjectId();
    try {
      const doc = await this.followUps.create({
        _id,
        ...rest,
        status: 'scheduled',
        attempts: 0,
        ...(note && { noteEnc: this.encryption.encrypt(note, noteContext(_id.toString())) }),
      });
      return this.toFollowUp(doc.toObject() as FollowUpRow);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return null;
      throw error;
    }
  }

  async findById(id: string): Promise<FollowUp | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.followUps.findById(id).lean<FollowUpRow>();
    return row ? this.toFollowUp(row) : null;
  }

  /** A request's follow-ups, soonest first (optionally one referral's only). */
  async listForRequest(requestId: string, referralId?: string): Promise<FollowUp[]> {
    const filter: QueryFilter<FollowUpEntity> = { requestId };
    if (referralId) filter.referralId = referralId;
    const rows = await this.followUps.find(filter).sort({ dueAt: 1, _id: 1 }).limit(500).lean<FollowUpRow[]>();
    return rows.map((row) => this.toFollowUp(row));
  }

  /** Scheduled follow-ups matching `filter` (for eager cancellation). */
  async findScheduled(filter: {
    requestId?: string;
    referralId?: string;
    automatic?: boolean;
    subject?: 'request' | 'referral';
  }): Promise<FollowUp[]> {
    const query: QueryFilter<FollowUpEntity> = { status: 'scheduled' };
    if (filter.requestId) query.requestId = filter.requestId;
    if (filter.referralId) query.referralId = filter.referralId;
    if (filter.automatic !== undefined) query.automatic = filter.automatic;
    if (filter.subject) query['condition.subject'] = filter.subject;
    const rows = await this.followUps.find(query).limit(100).lean<FollowUpRow[]>();
    return rows.map((row) => this.toFollowUp(row));
  }

  /**
   * Takes the oldest due follow-up for one executor: scheduled, due by `now`, and not held by
   * another executor's live claim. One atomic update, so of concurrent executors exactly one
   * gets each follow-up. Counts the attempt.
   */
  async claimDue(now: Date, leaseMs: number): Promise<FollowUp | null> {
    const row = await this.followUps
      .findOneAndUpdate(
        {
          status: 'scheduled',
          dueAt: { $lte: now },
          $or: [{ claimedUntil: { $exists: false } }, { claimedUntil: null }, { claimedUntil: { $lte: now } }],
        },
        { $set: { claimedUntil: new Date(now.getTime() + leaseMs) }, $inc: { attempts: 1 } },
        { sort: { dueAt: 1, _id: 1 }, returnDocument: 'after' },
      )
      .lean<FollowUpRow>();
    return row ? this.toFollowUp(row) : null;
  }

  /**
   * Ends a scheduled follow-up (`done`, `cancelled`, `failed`). With `claim`, only if this
   * executor's claim is still the one recorded. Null when it was no longer scheduled.
   */
  async finish(
    id: string,
    status: 'done' | 'cancelled' | 'failed',
    outcome: FollowUpOutcome,
    options: { claim?: Date; at?: Date } = {},
  ): Promise<FollowUp | null> {
    const filter: QueryFilter<FollowUpEntity> = { _id: id, status: 'scheduled' };
    if (options.claim) filter.claimedUntil = options.claim;
    const row = await this.followUps
      .findOneAndUpdate(
        filter,
        {
          $set: { status, outcome, ...(status !== 'cancelled' && { executedAt: options.at ?? new Date() }) },
          $unset: { claimedUntil: '' },
        },
        { returnDocument: 'after', runValidators: true },
      )
      .lean<FollowUpRow>();
    return row ? this.toFollowUp(row) : null;
  }

  /** After a failed attempt: due again later, claim released. */
  async reschedule(id: string, claim: Date, dueAt: Date): Promise<boolean> {
    const res = await this.followUps.updateOne(
      { _id: id, status: 'scheduled', claimedUntil: claim },
      { $set: { dueAt }, $unset: { claimedUntil: '' } },
    );
    return res.modifiedCount === 1;
  }

  private toFollowUp(row: FollowUpRow): FollowUp {
    const id = row._id.toString();
    const followUp: FollowUp = {
      id,
      requestId: row.requestId,
      ref: row.ref,
      type: row.type,
      audience: row.audience,
      dueAt: row.dueAt,
      status: row.status,
      attempts: row.attempts,
      createdBy: row.createdBy,
      automatic: row.automatic,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.referralId) followUp.referralId = row.referralId;
    if (row.condition) {
      followUp.condition = {
        subject: row.condition.subject,
        status: row.condition.status as FollowUpCondition['status'],
        since: row.condition.since,
      };
    }
    if (row.noteEnc) followUp.note = this.encryption.decrypt(row.noteEnc, noteContext(id));
    if (row.claimedUntil) followUp.claimedUntil = row.claimedUntil;
    if (row.executedAt) followUp.executedAt = row.executedAt;
    if (row.outcome) followUp.outcome = row.outcome;
    return followUp;
  }
}
