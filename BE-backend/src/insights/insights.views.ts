import { URGENCIES, type Urgency } from '../network/network.types.js';
import type {
  CategoryCount,
  ReferralOutcomeCount,
  RequestCounts,
  ResponseDurations,
} from '../response/response-stats.repository.js';
import {
  REFERRAL_STATUSES,
  REQUEST_STATUSES,
  type ReferralStatus,
  type RequestStatus,
} from '../response/response.types.js';
import type { InsightsFilter } from './insights.schemas.js';
import { summarizeDurations, suppress, suppressSummary } from './stats.js';

/**
 * Report shapes. Every number in a breakdown goes through `suppress` with the caller's
 * threshold (0 for super admins), so small cells come out as null. Totals are not suppressed.
 */

/** Statuses in reports: drafts are never counted. */
export const REPORTED_REQUEST_STATUSES = REQUEST_STATUSES.filter((status) => status !== 'draft');
/** A request that needs nothing more from anyone. */
export const FINISHED_REQUEST_STATUSES: readonly RequestStatus[] = ['resolved', 'closed', 'withdrawn'];

export function reportHeader(filter: InsightsFilter, minCellSize: number) {
  return {
    range: { from: filter.from.toISOString(), to: filter.to.toISOString() },
    filters: {
      categorySlug: filter.categorySlug ?? null,
      providerId: filter.providerId ?? null,
    },
    /** Non-zero counts below this are null; null when nothing is hidden. */
    minCellSize: minCellSize || null,
  };
}

export function overviewView(counts: RequestCounts, filter: InsightsFilter, k: number) {
  const finished = FINISHED_REQUEST_STATUSES.reduce((sum, s) => sum + (counts.byStatus[s] ?? 0), 0);
  return {
    ...reportHeader(filter, k),
    total: counts.total,
    open: suppress(counts.total - finished, k),
    closed: suppress(finished, k),
    escalated: suppress(counts.escalated, k),
    byStatus: Object.fromEntries(
      REPORTED_REQUEST_STATUSES.map((status) => [status, suppress(counts.byStatus[status] ?? 0, k)]),
    ) as Record<Exclude<RequestStatus, 'draft'>, number | null>,
    byUrgency: Object.fromEntries(
      URGENCIES.map((urgency) => [urgency, suppress(counts.byUrgency[urgency] ?? 0, k)]),
    ) as Record<Urgency, number | null>,
  };
}

export interface CategoryRow {
  category: string;
  label: string;
  total: number | null;
  buckets?: { start: string; count: number | null }[];
}

export function byCategoryView(
  rows: CategoryCount[],
  labels: Map<string, string>,
  filter: InsightsFilter,
  bucket: 'week' | 'month' | undefined,
  k: number,
) {
  const grouped = new Map<string, CategoryCount[]>();
  for (const row of rows) grouped.set(row.category, [...(grouped.get(row.category) ?? []), row]);
  const items: CategoryRow[] = [...grouped.entries()].map(([category, cells]) => ({
    category,
    label: labels.get(category) ?? category,
    total: suppress(
      cells.reduce((sum, cell) => sum + cell.count, 0),
      k,
    ),
    ...(bucket && {
      buckets: cells.map((cell) => ({
        start: cell.bucketStart!.toISOString(),
        count: suppress(cell.count, k),
      })),
    }),
  }));
  return {
    ...reportHeader(filter, k),
    bucket: bucket ?? null,
    total: rows.reduce((sum, row) => sum + row.count, 0),
    items,
  };
}

export const DURATION_METRICS = [
  'submittedToTriaged',
  'submittedToFirstReferralSent',
  'referralSentToAccepted',
  'submittedToResolved',
] as const satisfies readonly (keyof ResponseDurations)[];

export function responseTimesView(durations: ResponseDurations, filter: InsightsFilter, k: number) {
  return {
    ...reportHeader(filter, k),
    metrics: Object.fromEntries(
      DURATION_METRICS.map((metric) => [metric, suppressSummary(summarizeDurations(durations[metric]), k)]),
    ) as Record<(typeof DURATION_METRICS)[number], ReturnType<typeof suppressSummary>>,
  };
}

const statusCells = (counts: Map<ReferralStatus, number>, k: number) =>
  Object.fromEntries(
    REFERRAL_STATUSES.map((status) => [status, suppress(counts.get(status) ?? 0, k)]),
  ) as Record<ReferralStatus, number | null>;

export function referralOutcomesView(
  rows: ReferralOutcomeCount[],
  providerNames: Map<string, string>,
  filter: InsightsFilter,
  k: number,
) {
  const all = new Map<ReferralStatus, number>();
  const perProvider = new Map<string, Map<ReferralStatus, number>>();
  for (const row of rows) {
    all.set(row.status, (all.get(row.status) ?? 0) + row.count);
    const counts = perProvider.get(row.providerId) ?? new Map<ReferralStatus, number>();
    counts.set(row.status, row.count);
    perProvider.set(row.providerId, counts);
  }
  const sum = (counts: Map<ReferralStatus, number>) => [...counts.values()].reduce((a, b) => a + b, 0);
  return {
    ...reportHeader(filter, k),
    total: sum(all),
    byStatus: statusCells(all, k),
    byProvider: [...perProvider.entries()]
      .map(([providerId, counts]) => ({
        providerId,
        name: providerNames.get(providerId) ?? null,
        total: suppress(sum(counts), k),
        byStatus: statusCells(counts, k),
        _total: sum(counts),
      }))
      .sort((a, b) => b._total - a._total || (a.name ?? '').localeCompare(b.name ?? ''))
      .map(({ _total, ...item }) => item),
  };
}

export interface ProviderLoadRow {
  providerId: string;
  name: string | null;
  acceptingReferrals: boolean | null;
  /** Shown in the public directory (verified, active, not archived). */
  listed: boolean;
  pendingConsent: number;
  awaitingResponse: number;
  accepted: number;
  active: number;
}
