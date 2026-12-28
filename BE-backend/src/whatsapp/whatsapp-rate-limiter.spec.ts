import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { recipientKey, WhatsAppRateLimiter, windowStart, type WhatsAppRateCounters } from './whatsapp-rate-limiter.js';

describe('WhatsAppRateLimiter', () => {
  function setup(perRecipient = 3, global = 5) {
    const counts = new Map<string, number>();
    const counters = {
      increment: vi.fn(async (id: string) => {
        counts.set(id, (counts.get(id) ?? 0) + 1);
        return counts.get(id)!;
      }),
      decrement: vi.fn(async (id: string) => {
        counts.set(id, (counts.get(id) ?? 0) - 1);
      }),
    };
    const values = { WHATSAPP_MAX_OUTBOUND_PER_MINUTE: perRecipient, WHATSAPP_MAX_OUTBOUND_GLOBAL_PER_MINUTE: global };
    const config = { get: (key: keyof typeof values) => values[key] } as unknown as ConfigService<Env, true>;
    const limiter = new WhatsAppRateLimiter(config, counters as unknown as WhatsAppRateCounters);
    return { limiter, counts, counters };
  }

  const now = new Date('2026-12-19T10:00:30.000Z');

  it('allows up to the per-recipient limit in a minute, then refuses until the window ends', async () => {
    const { limiter } = setup(3, 100);
    for (let i = 0; i < 3; i++) expect(await limiter.acquire('237670000001', now)).toEqual({ allowed: true });
    expect(await limiter.acquire('237670000001', now)).toEqual({
      allowed: false,
      scope: 'recipient',
      retryAt: new Date('2026-12-19T10:01:00.000Z'),
    });
    // Another recipient is unaffected; the next minute starts afresh.
    expect(await limiter.acquire('237670000002', now)).toEqual({ allowed: true });
    expect(await limiter.acquire('237670000001', new Date('2026-12-19T10:01:00.000Z'))).toEqual({ allowed: true });
  });

  it('caps all recipients together, without counting refused messages', async () => {
    const { limiter, counts } = setup(10, 2);
    expect((await limiter.acquire('a', now)).allowed).toBe(true);
    expect((await limiter.acquire('b', now)).allowed).toBe(true);
    expect(await limiter.acquire('c', now)).toMatchObject({ allowed: false, scope: 'global' });
    const start = windowStart(now);
    expect(counts.get(`global:${start}`)).toBe(2);
    expect(counts.get(`${recipientKey('c')}:${start}`)).toBe(0);
  });

  it('does not count a recipient-refused message against the global cap', async () => {
    const { limiter, counts } = setup(1, 10);
    await limiter.acquire('a', now);
    expect((await limiter.acquire('a', now)).allowed).toBe(false);
    expect(counts.get(`global:${windowStart(now)}`)).toBe(1);
  });

  it('keys recipients by a hash, never the number', () => {
    expect(recipientKey('237670000001')).toMatch(/^to:[0-9a-f]{32}$/);
    expect(recipientKey('237670000001')).not.toContain('237670000001');
    expect(windowStart(now)).toBe(Date.parse('2026-12-19T10:00:00.000Z'));
  });
});
