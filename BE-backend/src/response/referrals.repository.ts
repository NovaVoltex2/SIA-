import { ConflictException, Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { ReferralEntity } from './response.schema.js';
import {
  ACTIVE_REFERRAL_STATUSES,
  PROVIDER_VISIBLE_STATUSES,
  type HistoryEntry,
  type Referral,
  type ReferralStatus,
} from './response.types.js';

export interface NewReferral {
  requestId: string;
  studentId: string;
  toProviderId: string;
  fromProviderId?: string;
  history: HistoryEntry[];
}

type ReferralRow = ReferralEntity & { _id: { toString(): string } };

@Injectable()
export class ReferralsRepository implements OnModuleInit {
  constructor(
    @InjectModel(ReferralEntity.name) private readonly referrals: Model<ReferralEntity>,
  ) {}

  async onModuleInit() {
    await this.referrals.createIndexes();
  }

  /** Always starts as `pending_consent`. 409 when the request already has an active referral. */
  async create(data: NewReferral): Promise<Referral> {
    try {
      const doc = await this.referrals.create({ ...data, status: 'pending_consent' });
      return toReferral(doc.toObject() as ReferralRow);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw new ConflictException('This request already has an active referral');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<Referral | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.referrals.findById(id).lean<ReferralRow>();
    return row ? toReferral(row) : null;
  }

  async findActive(requestId: string): Promise<Referral | null> {
    const row = await this.referrals
      .findOne({ requestId, status: { $in: [...ACTIVE_REFERRAL_STATUSES] } })
      .lean<ReferralRow>();
    return row ? toReferral(row) : null;
  }

  /** Oldest first: the request's referral history. */
  async listForRequest(requestId: string): Promise<Referral[]> {
    const rows = await this.referrals.find({ requestId }).sort({ _id: 1 }).lean<ReferralRow[]>();
    return rows.map(toReferral);
  }

  /** What a provider sees in its portal: never `pending_consent`, nor ones it never received. */
  async listForProvider(query: {
    providerId: string;
    status?: ReferralStatus;
    limit: number;
    cursor?: string;
  }): Promise<{ items: Referral[]; nextCursor: string | null }> {
    const filter: QueryFilter<ReferralEntity> = {
      toProviderId: query.providerId,
      sentAt: { $exists: true },
    };
    if (query.status) filter.status = query.status;
    if (query.cursor && isValidObjectId(query.cursor)) filter._id = { $lt: query.cursor };
    const rows = await this.referrals
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean<ReferralRow[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toReferral),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  /** The provider's referral for this request through which it may see the case, if any. */
  async findVisibleToProvider(requestId: string, providerId: string): Promise<Referral | null> {
    const row = await this.referrals
      .findOne({
        requestId,
        toProviderId: providerId,
        status: { $in: [...PROVIDER_VISIBLE_STATUSES] },
      })
      .sort({ _id: -1 })
      .lean<ReferralRow>();
    return row ? toReferral(row) : null;
  }

  /** Conditional on the current status, like requests: null when someone else moved it first. */
  async transition(
    id: string,
    from: ReferralStatus,
    entry: HistoryEntry & { status: ReferralStatus },
    set: Partial<Pick<ReferralEntity, 'consentId' | 'sentAt'>> = {},
  ): Promise<Referral | null> {
    const row = await this.referrals
      .findOneAndUpdate(
        { _id: id, status: from },
        { $set: { status: entry.status, ...set }, $push: { history: entry } },
        { new: true, runValidators: true },
      )
      .lean<ReferralRow>();
    return row ? toReferral(row) : null;
  }
}

function toReferral(row: ReferralRow): Referral {
  const referral: Referral = {
    id: row._id.toString(),
    requestId: row.requestId,
    studentId: row.studentId,
    toProviderId: row.toProviderId,
    status: row.status,
    history: (row.history ?? []).map((entry) => ({ ...entry })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.fromProviderId) referral.fromProviderId = row.fromProviderId;
  if (row.consentId) referral.consentId = row.consentId;
  if (row.sentAt) referral.sentAt = row.sentAt;
  return referral;
}
