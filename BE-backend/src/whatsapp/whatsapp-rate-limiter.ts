import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash } from 'node:crypto';
import type { Env } from '../config/env.schema.js';
import { WhatsAppRateCounterEntity } from './whatsapp.schema.js';
import { RATE_WINDOW_MS } from './whatsapp.types.js';

export type RateDecision =
  | { allowed: true }
  /** `retryAt`: when the current window ends. */
  | { allowed: false; scope: 'recipient' | 'global'; retryAt: Date };

/** `whatsapp_rate_counters`: atomic per-minute counters shared by every instance. */
@Injectable()
export class WhatsAppRateCounters implements OnModuleInit {
  constructor(@InjectModel(WhatsAppRateCounterEntity.name) private readonly counters: Model<WhatsAppRateCounterEntity>) {}

  async onModuleInit() {
    await this.counters.createIndexes();
  }

  /** Adds one to the counter and returns the new value (creating it, with its expiry, if new). */
  async increment(id: string, expiresAt: Date): Promise<number> {
    for (let attempt = 0; ; attempt++) {
      try {
        const row = await this.counters
          .findOneAndUpdate(
            { _id: id },
            { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
            { upsert: true, returnDocument: 'after' },
          )
          .lean<{ count: number }>();
        return row!.count;
      } catch (error) {
        // Two first increments at once: one upsert loses with a duplicate key; the retry updates.
        if (attempt > 0 || (error as { code?: number }).code !== 11000) throw error;
      }
    }
  }

  async decrement(id: string): Promise<void> {
    await this.counters.updateOne({ _id: id }, { $inc: { count: -1 } });
  }
}

/** The counter key for a recipient: a hash, so the counters never hold a phone number. */
export function recipientKey(waId: string): string {
  return `to:${createHash('sha256').update(waId).digest('hex').slice(0, 32)}`;
}

export function windowStart(now: Date): number {
  return Math.floor(now.getTime() / RATE_WINDOW_MS) * RATE_WINDOW_MS;
}

/**
 * Outbound limits for SIA's WhatsApp number (plan §11: an unofficial gateway's number can be
 * banned for spam): at most `WHATSAPP_MAX_OUTBOUND_PER_MINUTE` messages to one recipient and
 * `WHATSAPP_MAX_OUTBOUND_GLOBAL_PER_MINUTE` in all, per fixed minute window, across instances
 * (MongoDB counters). A refused message isn't counted. What to do when refused is the caller's
 * choice: `WhatsAppMessenger` drops the reply, notifications defer the row to the next window.
 */
@Injectable()
export class WhatsAppRateLimiter {
  private readonly perRecipient: number;
  private readonly global: number;

  constructor(
    config: ConfigService<Env, true>,
    private readonly counters: WhatsAppRateCounters,
  ) {
    this.perRecipient = config.get('WHATSAPP_MAX_OUTBOUND_PER_MINUTE', { infer: true });
    this.global = config.get('WHATSAPP_MAX_OUTBOUND_GLOBAL_PER_MINUTE', { infer: true });
  }

  /** Takes one slot for a message to `waId`, or says why not and until when. */
  async acquire(waId: string, now = new Date()): Promise<RateDecision> {
    const start = windowStart(now);
    const retryAt = new Date(start + RATE_WINDOW_MS);
    // Kept a little past the window, then removed by the TTL index.
    const expiresAt = new Date(start + 2 * RATE_WINDOW_MS);
    const recipientId = `${recipientKey(waId)}:${start}`;
    const globalId = `global:${start}`;

    if ((await this.counters.increment(recipientId, expiresAt)) > this.perRecipient) {
      await this.counters.decrement(recipientId);
      return { allowed: false, scope: 'recipient', retryAt };
    }
    if ((await this.counters.increment(globalId, expiresAt)) > this.global) {
      await Promise.all([this.counters.decrement(globalId), this.counters.decrement(recipientId)]);
      return { allowed: false, scope: 'global', retryAt };
    }
    return { allowed: true };
  }
}
