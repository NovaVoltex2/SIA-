import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, type Connection, Model, type QueryFilter } from 'mongoose';
import { FieldEncryptionService } from '../common/encryption/field-encryption.service.js';
import type { Urgency } from '../network/network.types.js';
import { RequestEntity } from './response.schema.js';
import type {
  AssistanceRequest,
  HistoryEntry,
  RequestStatus,
} from './response.types.js';

export interface NewRequest {
  studentId: string;
  category: string;
  urgency: Urgency;
  status: RequestStatus;
  title: string;
  description: string;
  history: HistoryEntry[];
  /** A summary drafted by the assistant (Phase 3), shared with providers in place of the description. */
  summary?: string;
  /** The assistant conversation the request came from. */
  conversationId?: string;
}

export interface RequestListQuery {
  limit: number;
  cursor?: string;
  studentId?: string;
  status?: RequestStatus;
  category?: string;
  urgency?: Urgency;
}

export interface RequestPage {
  items: AssistanceRequest[];
  nextCursor: string | null;
}

/** Fields a transition may set or clear along with the status. */
export interface TransitionChanges {
  set?: Partial<Pick<RequestEntity, 'assignedProviderId' | 'escalatedAt' | 'closedAt' | 'urgency'>>;
  unset?: ('assignedProviderId' | 'closedAt')[];
}

type RequestRow = RequestEntity & { _id: { toString(): string } };

@Injectable()
export class RequestsRepository implements OnModuleInit {
  constructor(
    @InjectModel(RequestEntity.name) private readonly requests: Model<RequestEntity>,
    @InjectConnection() private readonly connection: Connection,
    private readonly encryption: FieldEncryptionService,
  ) {}

  async onModuleInit() {
    await this.requests.createIndexes();
  }

  async create(data: NewRequest): Promise<AssistanceRequest> {
    const ref = await this.nextRef();
    const { description, ...rest } = data;
    const doc = await this.requests.create({
      ...rest,
      ref,
      descriptionEnc: this.encryption.encrypt(description, ref),
    });
    return this.toRequest(doc.toObject() as RequestRow);
  }

  async findByRef(ref: string): Promise<AssistanceRequest | null> {
    const row = await this.requests.findOne({ ref }).lean<RequestRow>();
    return row ? this.toRequest(row) : null;
  }

  async findById(id: string): Promise<AssistanceRequest | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.requests.findById(id).lean<RequestRow>();
    return row ? this.toRequest(row) : null;
  }

  async findManyByIds(ids: readonly string[]): Promise<Map<string, AssistanceRequest>> {
    const rows = await this.requests
      .find({ _id: { $in: ids.filter((id) => isValidObjectId(id)) } })
      .lean<RequestRow[]>();
    return new Map(rows.map((row) => [row._id.toString(), this.toRequest(row)]));
  }

  /** Newest first, paged by id. */
  async list(query: RequestListQuery): Promise<RequestPage> {
    const filter: QueryFilter<RequestEntity> = {};
    if (query.studentId) filter.studentId = query.studentId;
    if (query.status) filter.status = query.status;
    if (query.category) filter.category = query.category;
    if (query.urgency) filter.urgency = query.urgency;
    if (query.cursor && isValidObjectId(query.cursor)) filter._id = { $lt: query.cursor };

    const rows = await this.requests
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean<RequestRow[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((row) => this.toRequest(row)),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  /**
   * Moves the request only if it is still in `from`: of two concurrent moves, one wins and the
   * other gets null (and a 409 from the service).
   */
  async transition(
    id: string,
    from: RequestStatus,
    entry: HistoryEntry & { status: RequestStatus },
    changes: TransitionChanges = {},
  ): Promise<AssistanceRequest | null> {
    const update: Record<string, unknown> = {
      $set: { status: entry.status, ...changes.set },
      $push: { history: entry },
    };
    if (changes.unset?.length) {
      update.$unset = Object.fromEntries(changes.unset.map((field) => [field, '']));
    }
    const row = await this.requests
      .findOneAndUpdate({ _id: id, status: from }, update, { new: true, runValidators: true })
      .lean<RequestRow>();
    return row ? this.toRequest(row) : null;
  }

  /** Replaces the summary (staff-approved or edited version of the assistant's draft). */
  async setSummary(id: string, summary: string): Promise<AssistanceRequest | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.requests
      .findByIdAndUpdate(id, { $set: { summary } }, { new: true, runValidators: true })
      .lean<RequestRow>();
    return row ? this.toRequest(row) : null;
  }

  /** Category and urgency changes at triage, recorded in the history without a status change. */
  async reclassify(
    id: string,
    changes: { category?: string; urgency?: Urgency },
    entry: HistoryEntry,
  ): Promise<AssistanceRequest | null> {
    const row = await this.requests
      .findByIdAndUpdate(id, { $set: changes, $push: { history: entry } }, { new: true, runValidators: true })
      .lean<RequestRow>();
    return row ? this.toRequest(row) : null;
  }

  /** SIA-<year>-<6 digits>, from an atomic per-year counter. */
  private async nextRef(): Promise<string> {
    const year = new Date().getUTCFullYear();
    const counter = await this.connection
      .collection<{ _id: string; seq: number }>('counters')
      .findOneAndUpdate(
        { _id: `request_ref:${year}` },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' },
      );
    return `SIA-${year}-${String(counter!.seq).padStart(6, '0')}`;
  }

  private toRequest(row: RequestRow): AssistanceRequest {
    const request: AssistanceRequest = {
      id: row._id.toString(),
      ref: row.ref,
      studentId: row.studentId,
      category: row.category,
      urgency: row.urgency,
      status: row.status,
      title: row.title,
      description: this.encryption.decrypt(row.descriptionEnc, row.ref),
      history: (row.history ?? []).map((entry) => ({ ...entry })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (row.summary) request.summary = row.summary;
    if (row.assignedProviderId) request.assignedProviderId = row.assignedProviderId;
    if (row.escalatedAt) request.escalatedAt = row.escalatedAt;
    if (row.closedAt) request.closedAt = row.closedAt;
    return request;
  }
}
