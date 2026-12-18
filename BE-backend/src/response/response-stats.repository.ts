import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type PipelineStage } from 'mongoose';
import { ReferralEntity, RequestEntity } from './response.schema.js';
import {
  ACTIVE_REFERRAL_STATUSES,
  type ReferralStatus,
  type RequestStatus,
} from './response.types.js';
import type { Urgency } from '../network/network.types.js';

/**
 * Which requests a report covers: submitted (created) in [from, to), never drafts.
 * `providerId` keeps requests that were referred to that provider at least once.
 */
export interface StatsFilter {
  from: Date;
  to: Date;
  category?: string;
  providerId?: string;
}

export interface RequestCounts {
  total: number;
  byStatus: Partial<Record<RequestStatus, number>>;
  byUrgency: Partial<Record<Urgency, number>>;
  /** Requests escalated as emergencies at some point. */
  escalated: number;
}

export interface CategoryCount {
  category: string;
  /** Start of the week (Monday, UTC) or month, when bucketed. */
  bucketStart?: Date;
  count: number;
}

/** Durations in milliseconds, one per request (or per referral for `sentToAccepted`). */
export interface ResponseDurations {
  submittedToTriaged: number[];
  submittedToFirstReferralSent: number[];
  referralSentToAccepted: number[];
  submittedToResolved: number[];
}

export interface ReferralOutcomeCount {
  providerId: string;
  status: ReferralStatus;
  count: number;
}

export interface ProviderLoadCount {
  providerId: string;
  /** Proposed, waiting for the student's consent. */
  pendingConsent: number;
  /** Sent (or waiting for the student's answer), not yet accepted. */
  awaitingResponse: number;
  accepted: number;
}

/** Time of the first history entry with this status, or null. */
const firstAt = (status: string, history = '$history') => ({
  $min: {
    $map: {
      input: { $filter: { input: history, cond: { $eq: ['$$this.status', status] } } },
      in: '$$this.at',
    },
  },
});

/**
 * Read-only aggregations for SIA Insights. Returns counts and durations only: never
 * descriptions, notes, titles, refs or student ids.
 */
@Injectable()
export class ResponseStatsRepository {
  constructor(
    @InjectModel(RequestEntity.name) private readonly requests: Model<RequestEntity>,
    @InjectModel(ReferralEntity.name) private readonly referrals: Model<ReferralEntity>,
  ) {}

  async requestCounts(filter: StatsFilter): Promise<RequestCounts> {
    const match = await this.requestMatch(filter);
    const [result] = await this.requests.aggregate<{
      total: { n: number }[];
      byStatus: { _id: RequestStatus; n: number }[];
      byUrgency: { _id: Urgency; n: number }[];
      escalated: { n: number }[];
    }>([
      { $match: match },
      {
        $facet: {
          total: [{ $count: 'n' }],
          byStatus: [{ $group: { _id: '$status', n: { $sum: 1 } } }],
          byUrgency: [{ $group: { _id: '$urgency', n: { $sum: 1 } } }],
          escalated: [
            {
              $match: {
                $or: [{ escalatedAt: { $exists: true } }, { 'history.status': 'escalated_emergency' }],
              },
            },
            { $count: 'n' },
          ],
        },
      },
    ]);
    return {
      total: result?.total[0]?.n ?? 0,
      byStatus: Object.fromEntries((result?.byStatus ?? []).map((row) => [row._id, row.n])),
      byUrgency: Object.fromEntries((result?.byUrgency ?? []).map((row) => [row._id, row.n])),
      escalated: result?.escalated[0]?.n ?? 0,
    };
  }

  async countsByCategory(filter: StatsFilter, bucket?: 'week' | 'month'): Promise<CategoryCount[]> {
    const match = await this.requestMatch(filter);
    const bucketStart = bucket && {
      $dateTrunc: {
        date: '$createdAt',
        unit: bucket,
        timezone: 'UTC',
        ...(bucket === 'week' && { startOfWeek: 'monday' }),
      },
    };
    const rows = await this.requests.aggregate<{
      _id: { category: string; bucketStart?: Date };
      count: number;
    }>([
      { $match: match },
      {
        $group: {
          _id: { category: '$category', ...(bucketStart && { bucketStart }) },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.category': 1, '_id.bucketStart': 1 } },
    ]);
    return rows.map((row) => ({
      category: row._id.category,
      ...(row._id.bucketStart && { bucketStart: row._id.bucketStart }),
      count: row.count,
    }));
  }

  /** From the status history that CaseWorkflow writes (first entry of each status). */
  async responseDurations(filter: StatsFilter): Promise<ResponseDurations> {
    const match = await this.requestMatch(filter);
    const rows = await this.requests.aggregate<{
      submittedToTriaged: number | null;
      submittedToFirstReferralSent: number | null;
      submittedToResolved: number | null;
      referralSentToAccepted: number[];
    }>([
      { $match: match },
      {
        $project: {
          submittedAt: { $ifNull: [firstAt('submitted'), '$createdAt'] },
          triagedAt: firstAt('triaged'),
          resolvedAt: firstAt('resolved'),
        },
      },
      {
        $lookup: {
          from: this.referrals.collection.collectionName,
          let: { requestId: { $toString: '$_id' } },
          pipeline: [
            { $match: { $expr: { $eq: ['$requestId', '$$requestId'] } } },
            { $project: { _id: 0, sentAt: firstAt('sent'), acceptedAt: firstAt('accepted') } },
          ],
          as: 'referrals',
        },
      },
      {
        $project: {
          _id: 0,
          submittedToTriaged: { $subtract: ['$triagedAt', '$submittedAt'] },
          submittedToFirstReferralSent: { $subtract: [{ $min: '$referrals.sentAt' }, '$submittedAt'] },
          submittedToResolved: { $subtract: ['$resolvedAt', '$submittedAt'] },
          referralSentToAccepted: {
            $map: {
              input: {
                $filter: {
                  input: '$referrals',
                  cond: {
                    $and: [{ $ne: ['$$this.sentAt', null] }, { $ne: ['$$this.acceptedAt', null] }],
                  },
                },
              },
              in: { $subtract: ['$$this.acceptedAt', '$$this.sentAt'] },
            },
          },
        },
      },
    ]);
    const durations: ResponseDurations = {
      submittedToTriaged: [],
      submittedToFirstReferralSent: [],
      referralSentToAccepted: [],
      submittedToResolved: [],
    };
    const keep = (value: number | null | undefined): value is number =>
      typeof value === 'number' && value >= 0;
    for (const row of rows) {
      if (keep(row.submittedToTriaged)) durations.submittedToTriaged.push(row.submittedToTriaged);
      if (keep(row.submittedToFirstReferralSent)) {
        durations.submittedToFirstReferralSent.push(row.submittedToFirstReferralSent);
      }
      if (keep(row.submittedToResolved)) durations.submittedToResolved.push(row.submittedToResolved);
      durations.referralSentToAccepted.push(...row.referralSentToAccepted.filter(keep));
    }
    return durations;
  }

  /** Referrals proposed in [from, to), by provider and current status. */
  async referralOutcomes(filter: StatsFilter): Promise<ReferralOutcomeCount[]> {
    const pipeline: PipelineStage[] = [
      {
        $match: {
          createdAt: { $gte: filter.from, $lt: filter.to },
          ...(filter.providerId && { toProviderId: filter.providerId }),
        },
      },
    ];
    if (filter.category) {
      pipeline.push(
        {
          $lookup: {
            from: this.requests.collection.collectionName,
            let: {
              requestId: {
                $convert: { input: '$requestId', to: 'objectId', onError: null, onNull: null },
              },
            },
            pipeline: [
              { $match: { $expr: { $eq: ['$_id', '$$requestId'] } } },
              { $project: { _id: 0, category: 1 } },
            ],
            as: 'request',
          },
        },
        { $match: { 'request.category': filter.category } },
      );
    }
    pipeline.push(
      { $group: { _id: { providerId: '$toProviderId', status: '$status' }, count: { $sum: 1 } } },
      { $sort: { '_id.providerId': 1, '_id.status': 1 } },
    );
    const rows = await this.referrals.aggregate<{
      _id: { providerId: string; status: ReferralStatus };
      count: number;
    }>(pipeline);
    return rows.map((row) => ({ ...row._id, count: row.count }));
  }

  /** Active referrals per provider right now (not limited to a date range). */
  async activeLoad(providerId?: string): Promise<ProviderLoadCount[]> {
    const countOf = (statuses: ReferralStatus[]) => ({
      $sum: { $cond: [{ $in: ['$status', statuses] }, 1, 0] },
    });
    const rows = await this.referrals.aggregate<ProviderLoadCount & { _id: string }>([
      {
        $match: {
          status: { $in: [...ACTIVE_REFERRAL_STATUSES] },
          ...(providerId && { toProviderId: providerId }),
        },
      },
      {
        $group: {
          _id: '$toProviderId',
          pendingConsent: countOf(['pending_consent']),
          awaitingResponse: countOf(['sent', 'info_requested']),
          accepted: countOf(['accepted']),
        },
      },
      { $sort: { _id: 1 } },
    ]);
    return rows.map(({ _id, ...counts }) => ({ ...counts, providerId: _id }));
  }

  private async requestMatch(filter: StatsFilter): Promise<Record<string, unknown>> {
    const match: Record<string, unknown> = {
      createdAt: { $gte: filter.from, $lt: filter.to },
      status: { $ne: 'draft' },
    };
    if (filter.category) match.category = filter.category;
    if (filter.providerId) {
      // A referral comes after its request, so only referrals created since `from` can match.
      const ids = await this.referrals.distinct('requestId', {
        toProviderId: filter.providerId,
        createdAt: { $gte: filter.from },
      });
      match._id = {
        $in: ids.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id)),
      };
    }
    return match;
  }
}
