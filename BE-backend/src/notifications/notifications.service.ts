import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { QueueService } from '../queue/queue.service.js';
import { WhatsAppChannel } from '../whatsapp/whatsapp.channel.js';
import { SMS_SENDER, type SmsSender } from './channels/sms.channel.js';
import {
  defaultPrefs,
  type Notification,
  type NotificationData,
  type NotificationPrefs,
  type Priority,
  type TemplateKey,
} from './notification.types.js';
import {
  NotificationPrefsRepository,
  NotificationsRepository,
  type NewNotification,
} from './notifications.repository.js';
import { channelsFor, deliverAfter } from './preferences.js';

/** The SQS message type the worker handles (`NotificationDelivery`). */
export const DELIVER_NOTIFICATION = 'notification.deliver';
export interface DeliverPayload {
  notificationId: string;
}

/**
 * Turns an event into notifications (plan §5.4): read each recipient's preferences, write one
 * row per channel, enqueue the external ones. In-app rows are `sent` as soon as they're written
 * (the inbox and the SSE stream read them); email/SMS rows stay `pending` until the worker
 * delivers them, or are `skipped` at once when the channel can't reach the user.
 *
 * Rows are written before anything is enqueued, so a failed SQS send loses nothing: the
 * sweeper re-enqueues pending rows that no worker has handled after a few minutes.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly notifications: NotificationsRepository,
    private readonly prefs: NotificationPrefsRepository,
    private readonly queue: QueueService,
    private readonly config: ConfigService<Env, true>,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    private readonly whatsapp: WhatsAppChannel,
  ) {}

  async dispatch(
    userIds: string | readonly string[],
    templateKey: TemplateKey,
    data: NotificationData,
    priority: Priority = 'normal',
  ): Promise<Notification[]> {
    const ids = [...new Set(typeof userIds === 'string' ? [userIds] : userIds)];
    if (!ids.length) return [];
    // Only the ref is ever stored, whatever the caller passed.
    const safeData: NotificationData = { ref: data.ref };
    const saved = await this.prefs.findMany(ids);
    const now = new Date();

    const rows: NewNotification[] = [];
    for (const userId of ids) {
      const prefs = saved.get(userId) ?? defaultPrefs(userId);
      const notBefore = deliverAfter(prefs, priority, now);
      for (const channel of channelsFor(prefs, templateKey)) {
        const base = { userId, channel, templateKey, data: safeData, priority };
        if (channel === 'in_app') {
          rows.push({ ...base, status: 'sent', sentAt: now });
          continue;
        }
        const skip = this.skipReason(channel, prefs);
        if (skip) {
          rows.push({ ...base, status: 'skipped', lastError: skip });
        } else if (notBefore) {
          rows.push({ ...base, status: 'pending', notBefore });
        } else {
          rows.push({ ...base, status: 'pending', enqueuedAt: now });
        }
      }
    }

    const written = await this.notifications.insertMany(rows);
    await Promise.all(
      written
        .filter((row) => row.status === 'pending' && !row.notBefore)
        .map((row) => this.enqueue(row.id)),
    );
    return written;
  }

  /**
   * Re-enqueues pending email/SMS rows that no worker has handled since `afterMinutes` ago,
   * and rows whose quiet hours have ended. Run by the worker's sweeper on one instance.
   */
  async sweep(
    afterMinutes = this.config.get('NOTIFICATIONS_SWEEP_AFTER_MINUTES', { infer: true }),
    limit = 200,
  ): Promise<number> {
    const stale = await this.notifications.findStale(new Date(Date.now() - afterMinutes * 60_000), limit);
    let enqueued = 0;
    for (const row of stale) {
      if (await this.enqueue(row.id)) enqueued++;
    }
    if (enqueued) this.logger.log(`Re-enqueued ${enqueued} pending notification(s)`);
    return enqueued;
  }

  // ── Inbox ────────────────────────────────────────────────────────────────────

  listInbox(userId: string, query: { limit: number; cursor?: string; unread?: boolean }) {
    return this.notifications.listInbox({ userId, ...query });
  }

  unreadCount(userId: string) {
    return this.notifications.countUnread(userId);
  }

  /** 404 for someone else's notification, as for a missing one. */
  async markRead(userId: string, id: string): Promise<Notification> {
    const notification = await this.notifications.markRead(userId, id);
    if (!notification) throw new NotFoundException('No such notification');
    return notification;
  }

  markAllRead(userId: string) {
    return this.notifications.markAllRead(userId);
  }

  // ── Preferences ─────────────────────────────────────────────────────────────

  async getPrefs(userId: string): Promise<NotificationPrefs> {
    return (await this.prefs.find(userId)) ?? defaultPrefs(userId);
  }

  savePrefs(prefs: NotificationPrefs): Promise<NotificationPrefs> {
    return this.prefs.save(prefs);
  }

  private skipReason(channel: Exclude<NotificationPrefs['defaultChannels'][number], 'in_app'>, prefs: NotificationPrefs) {
    switch (channel) {
      case 'sms':
        if (!this.sms.configured) return 'sms not configured';
        return prefs.phone ? undefined : 'no phone number';
      case 'whatsapp':
        // Whether the student linked a number is checked at delivery (the worker loads it).
        return this.whatsapp.enabled ? undefined : 'whatsapp not configured';
      default:
        return undefined;
    }
  }

  private async enqueue(notificationId: string): Promise<boolean> {
    try {
      await this.queue.send<DeliverPayload>('notifications', DELIVER_NOTIFICATION, { notificationId });
      await this.notifications.markEnqueued([notificationId]);
      return true;
    } catch (error) {
      // The row stays pending; the sweeper tries again.
      this.logger.error(`Enqueueing notification ${notificationId} failed: ${(error as Error).message}`);
      return false;
    }
  }
}
