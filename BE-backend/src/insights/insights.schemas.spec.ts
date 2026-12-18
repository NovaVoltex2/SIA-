import { exportQuerySchema, insightsQuerySchema } from './insights.schemas.js';

const DAY = 24 * 60 * 60 * 1000;

describe('insights query', () => {
  it('defaults to the last 30 days', () => {
    const before = Date.now();
    const query = insightsQuerySchema.parse({});
    expect(query.to.getTime()).toBeGreaterThanOrEqual(before);
    expect(query.to.getTime() - query.from.getTime()).toBe(30 * DAY);
  });

  it('includes the whole of a date-only `to`', () => {
    const query = insightsQuerySchema.parse({ from: '2026-11-01', to: '2026-11-30' });
    expect(query.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(query.to.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('accepts date-times with an offset, and the filters', () => {
    const query = insightsQuerySchema.parse({
      from: '2026-11-01T08:00:00+01:00',
      to: '2026-11-02T00:00:00Z',
      categorySlug: 'Housing',
      providerId: '0123456789abcdef01234567',
    });
    expect(query.from.toISOString()).toBe('2026-11-01T07:00:00.000Z');
    expect(query.categorySlug).toBe('housing');
  });

  it('refuses an empty or reversed range, more than 366 days, and junk', () => {
    expect(insightsQuerySchema.safeParse({ from: '2026-11-02', to: '2026-11-01' }).success).toBe(false);
    expect(insightsQuerySchema.safeParse({ from: '2025-01-01', to: '2026-01-03' }).success).toBe(false);
    expect(insightsQuerySchema.safeParse({ from: '2025-01-01', to: '2025-12-31' }).success).toBe(true);
    expect(insightsQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
    expect(insightsQuerySchema.safeParse({ providerId: 'nope' }).success).toBe(false);
  });

  it('needs a known dataset to export', () => {
    expect(exportQuerySchema.safeParse({}).success).toBe(false);
    expect(exportQuerySchema.safeParse({ dataset: 'students' }).success).toBe(false);
    expect(exportQuerySchema.parse({ dataset: 'response-times' }).dataset).toBe('response-times');
  });
});
