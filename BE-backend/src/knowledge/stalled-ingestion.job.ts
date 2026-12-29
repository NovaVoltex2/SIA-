import { Injectable, Logger } from '@nestjs/common';
import { Locks } from '@nestjs/locks';
import { Interval } from '@nestjs/schedule';
import { StalledIngestion } from './stalled-ingestion.js';

export const STALLED_INGESTION_LOCK = 'knowledge:stalled-ingestion';

/**
 * Every 5 minutes, on one worker instance at a time, recovers knowledge documents whose ingestion
 * never ran or never finished. Provided by WorkerModule only.
 *
 * Takes the lock with `Locks.acquire()`, not `@OnOneInstance()` (see the worker rule in AGENTS.md).
 */
@Injectable()
export class StalledIngestionJob {
  private readonly logger = new Logger(StalledIngestionJob.name);

  constructor(
    private readonly stalled: StalledIngestion,
    private readonly locks: Locks,
  ) {}

  @Interval(5 * 60_000)
  async run() {
    const lock = await this.locks.acquire(STALLED_INGESTION_LOCK, { ttl: '4m' });
    if (!lock) return; // another instance is on it
    try {
      await this.stalled.run();
    } catch (error) {
      this.logger.error(`Stalled ingestion sweep failed: ${(error as Error).message}`);
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}
