import { z } from 'zod';
import { slug } from '../network/network.schemas.js';
import { objectId } from '../users/users.schemas.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_RANGE_DAYS = 30;
export const MAX_RANGE_DAYS = 366;

/** `2026-12-01` (UTC midnight) or a full ISO date-time with an offset. */
const instant = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export const INSIGHTS_DATASETS = [
  'overview',
  'requests-by-category',
  'response-times',
  'referral-outcomes',
  'providers-load',
] as const;
export type InsightsDataset = (typeof INSIGHTS_DATASETS)[number];

export const BUCKETS = ['week', 'month'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** The filter every report takes, resolved to a half-open range [from, to). */
export interface InsightsFilter {
  from: Date;
  to: Date;
  categorySlug?: string;
  providerId?: string;
}

const isDateOnly = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

const filterShape = {
  from: instant.optional(),
  to: instant.optional(),
  categorySlug: slug.optional(),
  providerId: objectId.optional(),
};

/**
 * `from` and `to` default to the last 30 days. A date-only `to` includes that whole day.
 * The range must be positive and at most 366 days.
 */
function resolveRange<T extends { from?: string; to?: string }>(value: T, ctx: z.RefinementCtx) {
  const { from: rawFrom, to: rawTo, ...rest } = value;
  const to = rawTo
    ? new Date(new Date(rawTo).getTime() + (isDateOnly(rawTo) ? DAY_MS : 0))
    : new Date();
  const from = rawFrom ? new Date(rawFrom) : new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
  if (from >= to) {
    ctx.addIssue({ code: 'custom', message: 'from must be before to', path: ['from'] });
    return z.NEVER;
  }
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    ctx.addIssue({
      code: 'custom',
      message: `the range may cover at most ${MAX_RANGE_DAYS} days`,
      path: ['from'],
    });
    return z.NEVER;
  }
  return { ...rest, from, to };
}

export const insightsQuerySchema = z.object(filterShape).transform(resolveRange);
export type InsightsQuery = z.output<typeof insightsQuerySchema>;

export const byCategoryQuerySchema = z
  .object({ ...filterShape, bucket: z.enum(BUCKETS).optional() })
  .transform(resolveRange);
export type ByCategoryQuery = z.output<typeof byCategoryQuerySchema>;

export const exportQuerySchema = z
  .object({ ...filterShape, dataset: z.enum(INSIGHTS_DATASETS), bucket: z.enum(BUCKETS).optional() })
  .transform(resolveRange);
export type ExportQuery = z.output<typeof exportQuerySchema>;
