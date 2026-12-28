import { Injectable, Logger } from '@nestjs/common';
import { Locks } from '@nestjs/locks';
import { Interval } from '@nestjs/schedule';
import { NotificationsService } from './notifications.service.js';

export const NOTIFICATIONS_SWEEPER_LOCK = 'notifications:sweeper';

/**
 * Every minute, on one worker instance at a time (`@nestjs/locks` on MongoDB), re-enqueues
 * pending email/SMS rows that no worker handled (lost or failed SQS sends) and rows whose
 * quiet hours are over. Provided by WorkerModule only, which imports ScheduleModule and
 * DistributedLocksModule.
 *
 * Takes the lock with `Locks.acquire()` rather than `@OnOneInstance()`: with the Observe
 * instrument (`worker.ts`) and no Observe keys, the scheduler calls jobs on a proxy that
 * `@nestjs/locks` didn't register, and decorated jobs throw instead of running.
 */
@Injectable()
export class NotificationsSweeper {
  private readonly logger = new Logger(NotificationsSweeper.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly locks: Locks,
  ) {}

  @Interval(60_000)
  async sweep() {
    const lock = await this.locks.acquire(NOTIFICATIONS_SWEEPER_LOCK, { ttl: '2m' });
    if (!lock) return; // another instance is on it
    try {
      await this.notifications.sweep();
    } catch (error) {
      this.logger.error(`Notification sweep failed: ${(error as Error).message}`);
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}
