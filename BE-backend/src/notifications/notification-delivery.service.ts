import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { QueueService } from '../queue/queue.service.js';
import { UsersRepository } from '../users/users.repository.js';
import {
  NOTIFICATION_CHANNELS,
  PermanentDeliveryError,
  type NotificationChannel,
} from './channels/channel.types.js';
import { defaultPrefs, MAX_ATTEMPTS } from './notification.types.js';
import { NotificationPrefsRepository, NotificationsRepository } from './notifications.repository.js';
import { DELIVER_NOTIFICATION, type DeliverPayload } from './notifications.service.js';

/** How long a worker holds a row while delivering it; a crashed worker's row frees up after. */
const DELIVERY_LOCK_MS = 2 * 60_000;

/**
 * The worker side: handles `notification.deliver` messages. Idempotent per row: it claims the
 * row (pending, due, unlocked) before sending, so a duplicate message or a re-enqueued row
 * that is already sent or being sent does nothing. The recipient's address, phone and
 * language are read at delivery time, never stored on the row or in the message.
 */
@Injectable()
export class NotificationDelivery implements OnModuleInit {
  private readonly logger = new Logger(NotificationDelivery.name);

  constructor(
    private readonly queue: QueueService,
    private readonly notifications: NotificationsRepository,
    private readonly prefs: NotificationPrefsRepository,
    private readonly users: UsersRepository,
    @Inject(NOTIFICATION_CHANNELS) private readonly channels: NotificationChannel[],
  ) {}

  onModuleInit() {
    this.queue.handle<DeliverPayload>('notifications', DELIVER_NOTIFICATION, (payload, _envelope, context) =>
      this.deliver(payload.notificationId, context.signal),
    );
  }

  /** Resolves when the row is done (or not ours to do); throws to have SQS retry it. */
  async deliver(notificationId: string, signal: AbortSignal = new AbortController().signal) {
    const row = await this.notifications.claim(notificationId, DELIVERY_LOCK_MS);
    if (!row) return;

    try {
      const channel = this.channels.find((candidate) => candidate.channel === row.channel);
      if (!channel) {
        await this.notifications.finish(row.id, 'skipped', `no ${row.channel} channel`);
        return;
      }
      const user = await this.users.findById(row.userId);
      if (!user || user.status !== 'active') {
        await this.notifications.finish(row.id, 'skipped', 'account not active');
        return;
      }
      const prefs = (await this.prefs.find(user.id)) ?? defaultPrefs(user.id);
      const outcome = await channel.deliver(
        row,
        {
          userId: user.id,
          email: user.email,
          language: prefs.language,
          ...(prefs.phone && { phone: prefs.phone }),
        },
        signal,
      );
      if (outcome.status === 'sent') {
        await this.notifications.finish(row.id, 'sent');
      } else if (outcome.status === 'deferred') {
        await this.notifications.defer(row.id, outcome.until, outcome.reason);
      } else {
        await this.notifications.finish(row.id, 'skipped', outcome.reason);
      }
    } catch (error) {
      const message = errorText(error);
      if (error instanceof PermanentDeliveryError || row.attempts >= MAX_ATTEMPTS) {
        this.logger.error(`Notification ${row.id} (${row.channel}) failed for good: ${message}`);
        await this.notifications.finish(row.id, 'failed', message);
        return;
      }
      await this.notifications.release(row.id, message);
      throw error;
    }
  }
}

/** Short, for `lastError`: provider replies only, never the message content. */
function errorText(error: unknown) {
  return (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300);
}
