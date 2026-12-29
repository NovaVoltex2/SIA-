import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AiUsageEntity } from './ai-config.schema.js';
import type { ModelPrice } from './ai.types.js';
import type { AttemptRecord } from './provider-runner.js';

/** Counts every provider call. Recording never slows a call down or fails it. */
@Injectable()
export class AiUsageService implements OnApplicationShutdown {
  private readonly logger = new Logger(AiUsageService.name);
  private readonly pending = new Set<Promise<void>>();

  constructor(@InjectModel(AiUsageEntity.name) private readonly rows: Model<AiUsageEntity>) {}

  record(attempt: AttemptRecord): void {
    const write = this.write(attempt)
      .catch((error: Error) => this.logger.error(`Recording AI usage failed: ${error.message}`))
      .finally(() => this.pending.delete(write));
    this.pending.add(write);
  }

  /** Waits for the writes under way (tests, shutdown). */
  async flush(): Promise<void> {
    await Promise.all(this.pending);
  }

  onApplicationShutdown() {
    return this.flush();
  }

  /** Totals of the last `days` days per capability, provider and model, busiest first, with today's requests. */
  async report(days: number) {
    const since = dayOf(new Date(Date.now() - (days - 1) * 86_400_000));
    const sum = Object.fromEntries(
      (['requests', 'failures', 'fallbacks', 'inputTokens', 'outputTokens', 'latencyMs', 'costUsd', 'unpriced'] as const).map((field) => [
        field,
        { $sum: `$${field}` },
      ]),
    );
    const rows = await this.rows.aggregate<{
      _id: { capability: string; provider: string; model: string };
      errors: Record<string, number>[];
      [field: string]: any;
    }>([
      { $match: { day: { $gte: since } } },
      {
        $group: {
          _id: { capability: '$capability', provider: '$provider', model: '$model' },
          ...sum,
          maxLatencyMs: { $max: '$maxLatencyMs' },
          today: { $sum: { $cond: [{ $eq: ['$day', dayOf(new Date())] }, '$requests', 0] } },
          errors: { $push: '$failureKinds' },
        },
      },
      { $sort: { requests: -1, _id: 1 } },
    ]);
    const items = rows.map(({ _id, errors, latencyMs, costUsd, unpriced, today, ...rest }) => ({
      ..._id,
      ...rest,
      requestsToday: today as number,
      errors: addUp(errors),
      averageLatencyMs: rest.requests ? Math.round(latencyMs / rest.requests) : 0,
      /** Null: no price was set for this model. */
      estimatedCostUsd: unpriced === rest.requests ? null : round(costUsd),
      unpricedRequests: unpriced as number,
    }));
    return { since, days, estimatedCostUsd: round(items.reduce((total, item) => total + (item.estimatedCostUsd ?? 0), 0)), items };
  }

  private async write({ capability, provider, model, task, outcome, latencyMs, usage, fallback, price }: AttemptRecord) {
    const failed = outcome !== 'ok' && outcome !== 'aborted';
    const key = { day: dayOf(new Date()), capability, provider, model, task };
    const update = {
      $inc: {
        requests: 1,
        failures: failed ? 1 : 0,
        fallbacks: fallback ? 1 : 0,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs,
        costUsd: price && outcome === 'ok' ? costOf(price, usage) : 0,
        unpriced: price ? 0 : 1,
        ...(failed && { [`failureKinds.${outcome}`]: 1 }),
      },
      $max: { maxLatencyMs: latencyMs },
    };
    try {
      await this.rows.updateOne(key, update, { upsert: true });
    } catch (error) {
      // Two first writes of the day at once: the row exists now.
      if ((error as { code?: number }).code !== 11000) throw error;
      await this.rows.updateOne(key, update);
    }
  }
}

export function costOf(price: ModelPrice, usage: { inputTokens: number; outputTokens: number }): number {
  return (
    (usage.inputTokens * (price.inputPerMillion ?? 0) + usage.outputTokens * (price.outputPerMillion ?? 0)) / 1_000_000 + (price.perRequest ?? 0)
  );
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
const round = (usd: number) => Math.round(usd * 1e6) / 1e6;

function addUp(rows: (Record<string, number> | undefined)[]): Record<string, number> {
  const total: Record<string, number> = {};
  for (const row of rows) for (const [kind, count] of Object.entries(row ?? {})) total[kind] = (total[kind] ?? 0) + count;
  return total;
}
