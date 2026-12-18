import { Injectable, Logger } from '@nestjs/common';
import { Locks } from '@nestjs/locks';
import { Interval } from '@nestjs/schedule';
import { FollowUpsService } from './follow-ups.service.js';

export const FOLLOW_UPS_LOCK = 'follow-ups:executor';

/**
 * Every minute, on one worker instance at a time (a `@nestjs/locks` lock on MongoDB), sends the
 * follow-ups that fell due. The claims are atomic too, so a second executor (a lapsed lock, a
 * manual run) never sends a follow-up twice. Provided by WorkerModule only.
 *
 * Takes the lock with `Locks.acquire()` rather than `@OnOneInstance()`: with the Observe
 * instrument (`worker.ts`), the decorated jobs are called on a proxy that `@nestjs/locks` doesn't
 * know, and they throw instead of running.
 */
@Injectable()
export class FollowUpsJob {
  private readonly logger = new Logger(FollowUpsJob.name);

  constructor(
    private readonly followUps: FollowUpsService,
    private readonly locks: Locks,
  ) {}

  @Interval(60_000)
  async run() {
    const lock = await this.locks.acquire(FOLLOW_UPS_LOCK, { ttl: '2m' });
    if (!lock) return; // another instance is on it
    try {
      await this.followUps.runDue();
    } catch (error) {
      this.logger.error(`Follow-up run failed: ${(error as Error).message}`);
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}
