import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { AuditLogEntity } from './audit.schema.js';
import type { AuditLog } from './audit.types.js';

export type NewAuditLog = Omit<AuditLog, 'id'>;

export interface AuditLogQuery {
  limit: number;
  cursor?: string;
  actorId?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  caseRef?: string;
  outcome?: AuditLog['outcome'];
  from?: Date;
  to?: Date;
}

type Row = AuditLogEntity & { _id: { toString(): string } };

/** The only place that touches `audit_logs`: inserts and reads, nothing else. */
@Injectable()
export class AuditLogsRepository implements OnModuleInit {
  constructor(@InjectModel(AuditLogEntity.name) private readonly logs: Model<AuditLogEntity>) {}

  async onModuleInit() {
    await this.logs.createIndexes();
  }

  async insert(entry: NewAuditLog): Promise<void> {
    await this.logs.create(entry);
  }

  /** Newest first (by `at`, then id), paged by id: `nextCursor` is null on the last page. */
  async list(query: AuditLogQuery): Promise<{ items: AuditLog[]; nextCursor: string | null }> {
    const filter: QueryFilter<AuditLogEntity> = {};
    if (query.actorId) filter.actorId = query.actorId;
    if (query.action) filter.action = query.action;
    if (query.resourceType) filter.resourceType = query.resourceType;
    if (query.resourceId) filter.resourceId = query.resourceId;
    if (query.caseRef) filter.caseRef = query.caseRef;
    if (query.outcome) filter.outcome = query.outcome;
    if (query.from || query.to) {
      filter.at = { ...(query.from && { $gte: query.from }), ...(query.to && { $lte: query.to }) };
    }

    if (query.cursor && isValidObjectId(query.cursor)) {
      const last = await this.logs.findById(query.cursor).select('at').lean<Row>();
      if (last) {
        // Strictly after the cursor in (at desc, _id desc) order.
        filter.$or = [{ at: { $lt: last.at } }, { at: last.at, _id: { $lt: query.cursor } }];
      }
    }

    const rows = await this.logs
      .find(filter)
      .sort({ at: -1, _id: -1 })
      .limit(query.limit + 1)
      .lean<Row[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toAuditLog),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }
}

function toAuditLog(row: Row): AuditLog {
  const log: AuditLog = {
    id: row._id.toString(),
    at: row.at,
    action: row.action,
    outcome: row.outcome,
    actorId: row.actorId ?? null,
    actorRoles: [...(row.actorRoles ?? [])],
  };
  for (const key of ['resourceType', 'resourceId', 'caseRef', 'ip', 'userAgent', 'requestId'] as const) {
    if (row[key]) log[key] = row[key];
  }
  if (row.meta) log.meta = row.meta;
  return log;
}
