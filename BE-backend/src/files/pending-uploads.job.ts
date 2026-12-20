import { Injectable, Logger } from '@nestjs/common';
import { Locks } from '@nestjs/locks';
import { Interval } from '@nestjs/schedule';
import { PendingUploadsCleanup } from './pending-uploads.cleanup.js';

export const PENDING_UPLOADS_LOCK = 'files:pending-uploads';

/**
 * Every 10 minutes, on one worker instance at a time (`@nestjs/locks` on MongoDB), expires
 * uploads never confirmed and deletes their objects. Provided by WorkerModule only.
 *
 * Takes the lock with `Locks.acquire()`, not `@OnOneInstance()` (see the worker rule in AGENTS.md).
 */
@Injectable()
export class PendingUploadsJob {
  private readonly logger = new Logger(PendingUploadsJob.name);

  constructor(
    private readonly cleanup: PendingUploadsCleanup,
    private readonly locks: Locks,
  ) {}

  @Interval(10 * 60_000)
  async run() {
    const lock = await this.locks.acquire(PENDING_UPLOADS_LOCK, { ttl: '5m' });
    if (!lock) return; // another instance is on it
    try {
      await this.cleanup.run();
    } catch (error) {
      this.logger.error(`Pending upload cleanup failed: ${(error as Error).message}`);
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}
