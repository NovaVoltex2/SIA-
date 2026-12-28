import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type mongo, type QueryFilter } from 'mongoose';
import { NotificationEntity, NotificationPrefsEntity } from './notification.schema.js';
import {
  MAX_ATTEMPTS,
  type Channel,
  type Notification,
  type NotificationData,
  type NotificationPrefs,
  type NotificationStatus,
  type Priority,
  type TemplateKey,
} from './notification.types.js';

export interface NewNotification {
  userId: string;
  channel: Channel;
  templateKey: TemplateKey;
  data: NotificationData;
  priority: Priority;
  status: NotificationStatus;
  sentAt?: Date;
  lastError?: string;
  notBefore?: Date;
  enqueuedAt?: Date;
}

export type NotificationRow = NotificationEntity & { _id: { toString(): string } };

const notLocked = (now: Date) => ({
  $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lt: now } }],
});
const due = (now: Date) => ({ $or: [{ notBefore: { $exists: false } }, { notBefore: { $lte: now } }] });

/** The only place that touches `notifications`. */
@Injectable()
export class NotificationsRepository implements OnModuleInit {
  constructor(
    @InjectModel(NotificationEntity.name) private readonly notifications: Model<NotificationEntity>,
  ) {}

  async onModuleInit() {
    await this.notifications.createIndexes();
  }

  async insertMany(rows: NewNotification[]): Promise<Notification[]> {
    if (!rows.length) return [];
    const docs = await this.notifications.insertMany(rows);
    return docs.map((doc) => toNotification(doc.toObject() as NotificationRow));
  }

  async findById(id: string): Promise<Notification | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.notifications.findById(id).lean<NotificationRow>();
    return row ? toNotification(row) : null;
  }

  /** A user's in-app inbox, newest first, paged by id. */
  async listInbox(query: {
    userId: string;
    limit: number;
    cursor?: string;
    unread?: boolean;
  }): Promise<{ items: Notification[]; nextCursor: string | null }> {
    const filter: QueryFilter<NotificationEntity> = { userId: query.userId, channel: 'in_app' };
    if (query.unread) filter.readAt = { $exists: false };
    if (query.cursor && isValidObjectId(query.cursor)) filter._id = { $lt: query.cursor };
    const rows = await this.notifications
      .find(filter)
      .sort({ _id: -1 })
      .limit(query.limit + 1)
      .lean<NotificationRow[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toNotification),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  async countUnread(userId: string): Promise<number> {
    return this.notifications.countDocuments({
      userId,
      channel: 'in_app',
      readAt: { $exists: false },
    });
  }

  /** Marks the user's own in-app row read (idempotent); null when it isn't theirs. */
  async markRead(userId: string, id: string): Promise<Notification | null> {
    if (!isValidObjectId(id)) return null;
    await this.notifications.updateOne(
      { _id: id, userId, channel: 'in_app', readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    const row = await this.notifications.findOne({ _id: id, userId, channel: 'in_app' }).lean<NotificationRow>();
    return row ? toNotification(row) : null;
  }

  async markAllRead(userId: string): Promise<number> {
    const res = await this.notifications.updateMany(
      { userId, channel: 'in_app', readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    return res.modifiedCount;
  }

  /**
   * New in-app rows, from every instance (a MongoDB change stream: Atlas and Atlas Local are
   * replica sets). Feeds the SSE streams wherever the user is connected.
   */
  watchInbox(): mongo.ChangeStream<NotificationRow, mongo.ChangeStreamInsertDocument<NotificationRow>> {
    return this.notifications.watch<NotificationRow, mongo.ChangeStreamInsertDocument<NotificationRow>>([
      { $match: { operationType: 'insert', 'fullDocument.channel': 'in_app' } },
    ]);
  }

  async markEnqueued(ids: string[], at = new Date()) {
    if (ids.length) await this.notifications.updateMany({ _id: { $in: ids } }, { $set: { enqueuedAt: at } });
  }

  /**
   * Takes a pending, due, unlocked row for delivery: locks it for `lockMs` and counts the
   * attempt. Null when it is done, not due, or another worker holds it.
   */
  async claim(id: string, lockMs: number): Promise<Notification | null> {
    if (!isValidObjectId(id)) return null;
    const now = new Date();
    const row = await this.notifications
      .findOneAndUpdate(
        { _id: id, status: 'pending', $and: [notLocked(now), due(now)] },
        { $set: { lockedUntil: new Date(now.getTime() + lockMs) }, $inc: { attempts: 1 } },
        { returnDocument: 'after' },
      )
      .lean<NotificationRow>();
    return row ? toNotification(row) : null;
  }

  /** Final outcome: sent, skipped or failed. */
  async finish(id: string, status: Exclude<NotificationStatus, 'pending'>, lastError?: string) {
    await this.notifications.updateOne(
      { _id: id, status: 'pending' },
      {
        $set: { status, ...(status === 'sent' && { sentAt: new Date() }), ...(lastError && { lastError }) },
        $unset: { lockedUntil: '' },
      },
    );
  }

  /** A failed attempt that will be retried: unlocked, still pending. */
  async release(id: string, lastError: string) {
    await this.notifications.updateOne(
      { _id: id, status: 'pending' },
      { $set: { lastError }, $unset: { lockedUntil: '' } },
    );
  }

  /**
   * Postpones a claimed row to `until` without spending the attempt: unlocked, still pending,
   * and no longer marked enqueued, so the sweeper sends it again once it is due.
   */
  async defer(id: string, until: Date, reason: string) {
    await this.notifications.updateOne(
      { _id: id, status: 'pending' },
      {
        $set: { notBefore: until, lastError: reason },
        $unset: { lockedUntil: '', enqueuedAt: '' },
        $inc: { attempts: -1 },
      },
    );
  }

  /**
   * Rows the sweeper should enqueue again: pending external rows that are due, not locked,
   * with attempts left, and not enqueued since `staleBefore` (or never: held by quiet hours,
   * or the first send to SQS failed).
   */
  async findStale(staleBefore: Date, limit: number): Promise<Notification[]> {
    const now = new Date();
    const rows = await this.notifications
      .find({
        status: 'pending',
        channel: { $ne: 'in_app' },
        attempts: { $lt: MAX_ATTEMPTS },
        $and: [
          notLocked(now),
          due(now),
          { $or: [{ enqueuedAt: { $exists: false } }, { enqueuedAt: { $lt: staleBefore } }] },
        ],
      })
      .sort({ _id: 1 })
      .limit(limit)
      .lean<NotificationRow[]>();
    return rows.map(toNotification);
  }
}

type PrefsRow = NotificationPrefsEntity & { _id: unknown };

/** The only place that touches `notification_prefs`. */
@Injectable()
export class NotificationPrefsRepository implements OnModuleInit {
  constructor(
    @InjectModel(NotificationPrefsEntity.name) private readonly prefs: Model<NotificationPrefsEntity>,
  ) {}

  async onModuleInit() {
    await this.prefs.createIndexes();
  }

  async find(userId: string): Promise<NotificationPrefs | null> {
    const row = await this.prefs.findOne({ userId }).lean<PrefsRow>();
    return row ? toPrefs(row) : null;
  }

  async findMany(userIds: string[]): Promise<Map<string, NotificationPrefs>> {
    const rows = await this.prefs.find({ userId: { $in: userIds } }).lean<PrefsRow[]>();
    return new Map(rows.map((row) => [row.userId, toPrefs(row)]));
  }

  /** Replaces the user's preferences. */
  async save(prefs: NotificationPrefs): Promise<NotificationPrefs> {
    const { quietHours, phone, ...rest } = prefs;
    const unset: Record<string, ''> = {};
    if (!quietHours) unset.quietHours = '';
    if (!phone) unset.phone = '';
    const row = await this.prefs
      .findOneAndUpdate(
        { userId: prefs.userId },
        {
          $set: { ...rest, ...(quietHours && { quietHours }), ...(phone && { phone }) },
          ...(Object.keys(unset).length && { $unset: unset }),
        },
        { upsert: true, returnDocument: 'after', runValidators: true },
      )
      .lean<PrefsRow>();
    return toPrefs(row!);
  }
}

export function toNotification(row: NotificationRow): Notification {
  const notification: Notification = {
    id: row._id.toString(),
    userId: row.userId,
    channel: row.channel,
    templateKey: row.templateKey,
    data: { ref: row.data?.ref ?? '' },
    priority: row.priority,
    status: row.status,
    attempts: row.attempts,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.readAt) notification.readAt = row.readAt;
  if (row.sentAt) notification.sentAt = row.sentAt;
  if (row.lastError) notification.lastError = row.lastError;
  if (row.notBefore) notification.notBefore = row.notBefore;
  return notification;
}

function toPrefs(row: PrefsRow): NotificationPrefs {
  const prefs: NotificationPrefs = {
    userId: row.userId,
    language: row.language,
    defaultChannels: [...row.defaultChannels],
    events: { ...row.events },
  };
  if (row.quietHours) {
    prefs.quietHours = { start: row.quietHours.start, end: row.quietHours.end, timeZone: row.quietHours.timeZone };
  }
  if (row.phone) prefs.phone = row.phone;
  return prefs;
}
