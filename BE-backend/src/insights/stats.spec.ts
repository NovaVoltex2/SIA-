import { percentile, summarizeDurations, suppress, suppressSummary } from './stats.js';

describe('percentile', () => {
  it('interpolates between the closest ranks', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90)).toBeCloseTo(91);
  });

  it('returns the ends at 0 and 100, the only value for one, and null for none', () => {
    expect(percentile([3, 7, 9], 0)).toBe(3);
    expect(percentile([3, 7, 9], 100)).toBe(9);
    expect(percentile([42], 90)).toBe(42);
    expect(percentile([], 50)).toBeNull();
  });

  it('refuses p outside 0–100', () => {
    expect(() => percentile([1], 101)).toThrow(RangeError);
    expect(() => percentile([1], -1)).toThrow(RangeError);
  });
});

describe('summarizeDurations', () => {
  it('sorts its input, counts it and rounds to whole milliseconds', () => {
    expect(summarizeDurations([4000, 1000, 3000, 2001])).toEqual({ count: 4, medianMs: 2501, p90Ms: 3700 });
  });

  it('gives nulls without values', () => {
    expect(summarizeDurations([])).toEqual({ count: 0, medianMs: null, p90Ms: null });
  });
});

describe('suppress', () => {
  it('hides small non-zero counts and keeps zero and larger ones', () => {
    expect(suppress(0, 3)).toBe(0);
    expect(suppress(1, 3)).toBeNull();
    expect(suppress(2, 3)).toBeNull();
    expect(suppress(3, 3)).toBe(3);
  });

  it('shows everything at threshold 0', () => {
    expect(suppress(1, 0)).toBe(1);
  });

  it('hides a duration summary built from too few cases', () => {
    expect(suppressSummary({ count: 2, medianMs: 10, p90Ms: 20 }, 3)).toEqual({
      count: null,
      medianMs: null,
      p90Ms: null,
    });
    expect(suppressSummary({ count: 0, medianMs: null, p90Ms: null }, 3)).toEqual({
      count: 0,
      medianMs: null,
      p90Ms: null,
    });
    expect(suppressSummary({ count: 2, medianMs: 10, p90Ms: 20 }, 0)).toEqual({ count: 2, medianMs: 10, p90Ms: 20 });
  });
});
