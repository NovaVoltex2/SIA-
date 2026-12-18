/** Small, pure helpers for the Insights reports. */

/**
 * Smallest count shown in a breakdown to anyone but a super_admin: a cell of 1 or 2 requests
 * (for example "1 escalated request in a sensitive category this week") can point to a student.
 * Zero is always shown.
 */
export const MIN_CELL_SIZE = 3;

/**
 * Percentile `p` (0–100) of values sorted ascending, by linear interpolation between the closest
 * ranks (the "inclusive" method used by spreadsheets' PERCENTILE.INC and numpy's default).
 * Null for an empty list.
 */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (p < 0 || p > 100 || Number.isNaN(p)) throw new RangeError('p must be between 0 and 100');
  const rank = (p / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (rank - lower);
}

export interface DurationSummary {
  count: number;
  /** Milliseconds, rounded. */
  medianMs: number | null;
  p90Ms: number | null;
}

export function summarizeDurations(values: readonly number[]): DurationSummary {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (value: number | null) => (value === null ? null : Math.round(value));
  return {
    count: sorted.length,
    medianMs: round(percentile(sorted, 50)),
    p90Ms: round(percentile(sorted, 90)),
  };
}

/** A count, or null when it's a small non-zero cell hidden at this threshold (0 = show all). */
export function suppress(count: number, minCellSize: number): number | null {
  return count > 0 && count < minCellSize ? null : count;
}

/** Hides a duration summary built from too few cases: one case's duration is that case. */
export function suppressSummary(summary: DurationSummary, minCellSize: number): DurationSummary | {
  count: null;
  medianMs: null;
  p90Ms: null;
} {
  return suppress(summary.count, minCellSize) === null
    ? { count: null, medianMs: null, p90Ms: null }
    : summary;
}
