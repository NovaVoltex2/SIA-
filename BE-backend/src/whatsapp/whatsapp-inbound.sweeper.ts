import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Locks } from '@nestjs/locks';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.schema.js';
import { WhatsAppInboundScheduler } from './whatsapp-inbound.scheduler.js';
import { WhatsAppMessagesRepository } from './whatsapp-messages.repository.js';
import { INBOUND_SWEEP_BATCH, MAX_INBOUND_SWEEPS } from './whatsapp.types.js';

export const WHATSAPP_SWEEPER_LOCK = 'whatsapp:inbound-sweeper';

export interface InboundSweepResult {
  requeued: number;
  failed: number;
}

/**
 * Re-enqueues inbound messages that were stored but never processed: the webhook's SQS send
 * failed (the message is stored first, so nothing is lost), or the job was lost or its worker
 * crashed. A message waits `WHATSAPP_SWEEP_AFTER_MINUTES` after it arrived (or after its last
 * sweep) before it is sent again, at most `MAX_INBOUND_SWEEPS` times; then it is marked
 * `failed`. Safe alongside SQS redeliveries: the processor claims the row before replying, so
 * an extra job for a message that is being or was handled does nothing.
 */
@Injectable()
export class WhatsAppInboundSweep {
  private readonly logger = new Logger('WhatsApp');

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly messages: WhatsAppMessagesRepository,
    private readonly scheduler: WhatsAppInboundScheduler,
  ) {}

  async sweep(
    afterMinutes = this.config.get('WHATSAPP_SWEEP_AFTER_MINUTES', { infer: true }),
    limit = INBOUND_SWEEP_BATCH,
    now = new Date(),
  ): Promise<InboundSweepResult> {
    const cutoff = new Date(now.getTime() - afterMinutes * 60_000);
    const stuck = await this.messages.findUnprocessed(cutoff, limit, now);
    const result: InboundSweepResult = { requeued: 0, failed: 0 };
    for (const row of stuck) {
      if (row.sweepCount >= MAX_INBOUND_SWEEPS) {
        if (await this.messages.failUnprocessed(row.id)) result.failed++;
        continue;
      }
      // Count the sweep first: if the send then fails, the next run tries again after the wait.
      if (!(await this.messages.recordSweep(row.id, row.sweepCount, now))) continue;
      try {
        await this.scheduler.schedule({ messageId: row.id }, { sweep: row.sweepCount + 1 });
        result.requeued++;
      } catch (error) {
        this.logger.error(`Re-enqueueing WhatsApp message ${row.id} failed: ${(error as Error).message}`);
      }
    }
    if (result.requeued || result.failed) {
      this.logger.warn(`WhatsApp inbound sweep: ${result.requeued} re-enqueued, ${result.failed} given up`);
    }
    return result;
  }
}

/**
 * Runs the sweep every minute in the worker, on one instance at a time (`Locks.acquire()`, not
 * `@OnOneInstance()`: see `NotificationsSweeper`).
 */
@Injectable()
export class WhatsAppInboundSweeper {
  private readonly logger = new Logger('WhatsApp');

  constructor(
    private readonly sweep: WhatsAppInboundSweep,
    private readonly locks: Locks,
  ) {}

  @Interval(60_000)
  async run(): Promise<void> {
    const lock = await this.locks.acquire(WHATSAPP_SWEEPER_LOCK, { ttl: '2m' });
    if (!lock) return; // another instance is on it
    try {
      await this.sweep.sweep();
    } catch (error) {
      this.logger.error(`WhatsApp inbound sweep failed: ${(error as Error).message}`);
    } finally {
      await lock.release().catch(() => undefined);
    }
  }
}
