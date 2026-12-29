import type { ProviderConfig } from './ai.types.js';
import { ProviderError, type ProviderErrorKind } from './provider-error.js';
import { OUTAGE_AFTER, OUTAGE_MS, ProviderRunner, type AttemptRecord, type RunTarget } from './provider-runner.js';

const target = (name: string, over: Partial<ProviderConfig> = {}, timeoutMs = 1000): RunTarget<'chat'> => ({
  provider: { name, label: name, adapter: 'fake', builtIn: true, enabled: true, maxConcurrency: 8, models: [], options: {}, ...over },
  model: { name: `${name}-model`, capabilities: ['chat'], features: {} },
  client: name as never,
  timeoutMs,
});
const options = { capability: 'chat' as const, task: 'answer' };
const fail = (kind: ProviderErrorKind, provider = 'a', extra = {}) => new ProviderError(kind, provider, extra);
const usage = { inputTokens: 1, outputTokens: 2 };

function setup() {
  const records: AttemptRecord[] = [];
  return { runner: new ProviderRunner((attempt) => records.push(attempt)), records };
}

describe('ProviderRunner', () => {
  it('retries a provider hiccup once and records both attempts', async () => {
    const { runner, records } = setup();
    const work = vi.fn().mockRejectedValueOnce(fail('unavailable')).mockResolvedValue({ value: 'ok', usage });
    expect(await runner.run([target('a')], options, work)).toEqual({
      value: 'ok',
      usage,
      servedBy: { provider: 'a', model: 'a-model', fallback: false },
    });
    expect(records.map(({ outcome }) => outcome)).toEqual(['unavailable', 'ok']);
  });

  it.each(['auth', 'invalid_request', 'refused', 'bad_response', 'timeout'] as const)('never repeats a call after %s', async (kind) => {
    const work = vi.fn().mockRejectedValue(fail(kind));
    await expect(setup().runner.run([target('a')], options, work)).rejects.toMatchObject({ kind });
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('makes one attempt only when the call could charge or create twice', async () => {
    const work = vi.fn().mockRejectedValue(fail('unavailable'));
    await expect(setup().runner.run([target('a')], { ...options, repeatable: false }, work)).rejects.toThrow();
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('falls back when the provider cannot serve, and says who answered', async () => {
    const { runner, records } = setup();
    const work = vi.fn(async (client: unknown) => {
      if (client === ('a' as never)) throw fail('auth');
      return { value: client };
    });
    const { value, servedBy } = await runner.run([target('a'), target('b')], options, work);
    expect(value).toBe('b');
    expect(servedBy).toEqual({ provider: 'b', model: 'b-model', fallback: true });
    expect(records.map(({ provider, fallback }) => [provider, fallback])).toEqual([['a', false], ['b', true]]);
  });

  it.each(['refused', 'invalid_request', 'bad_response'] as const)('does not hide %s behind another model', async (kind) => {
    const work = vi.fn().mockRejectedValue(fail(kind));
    await expect(setup().runner.run([target('a'), target('b')], options, work)).rejects.toMatchObject({ kind, provider: 'a' });
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('gives each provider its own time limit, then falls back', async () => {
    const work = vi.fn((client: unknown, signal: AbortSignal) =>
      client === ('a' as never)
        ? new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
        : Promise.resolve({ value: 'late but fine' }),
    );
    expect((await setup().runner.run([target('a', {}, 30), target('b')], options, work)).value).toBe('late but fine');
  });

  it('stops everything when the caller gives up', async () => {
    const controller = new AbortController();
    const work = vi.fn(async () => {
      controller.abort();
      throw new Error('cut');
    });
    await expect(setup().runner.run([target('a'), target('b')], { ...options, signal: controller.signal }, work)).rejects.toMatchObject({ kind: 'aborted' });
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('retries a stream only before its first piece', async () => {
    const { runner } = setup();
    let calls = 0;
    const collect = async (work: () => AsyncGenerator<string | { usage: typeof usage }>) => {
      const seen: unknown[] = [];
      for await (const chunk of runner.stream([target('a'), target('b')], options, work)) seen.push(chunk);
      return seen;
    };
    expect(
      await collect(async function* () {
        if (++calls === 1) throw fail('unavailable');
        yield 'Hi';
        yield { usage };
      }),
    ).toEqual(['Hi', { usage, servedBy: { provider: 'a', model: 'a-model', fallback: false } }]);
    calls = 0;
    await expect(
      collect(async function* () {
        calls++;
        yield 'Half an ans';
        throw fail('unavailable');
      }),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    expect(calls).toBe(1);
  });

  it('leaves a provider that keeps failing alone for a while, without touching the others', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { runner } = setup();
      const down = vi.fn().mockRejectedValue(fail('timeout'));
      for (let i = 0; i < OUTAGE_AFTER; i++) await runner.run([target('a')], options, down).catch(() => undefined);
      expect(runner.health('a')).toMatchObject({ status: 'down', lastError: { kind: 'timeout' } });
      await expect(runner.run([target('a')], options, down)).rejects.toThrow(/paused/);
      expect(down).toHaveBeenCalledTimes(OUTAGE_AFTER);
      expect((await runner.run([target('b')], options, async () => ({ value: 1 }))).value).toBe(1);
      vi.setSystemTime(Date.now() + OUTAGE_MS + 1);
      expect((await runner.run([target('a')], options, async () => ({ value: 2 }))).value).toBe(2);
      expect(runner.health('a').status).toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });

  it("respects a provider's Retry-After instead of asking again", async () => {
    const { runner } = setup();
    const work = vi.fn().mockRejectedValue(fail('rate_limit', 'a', { retryAfterMs: 20_000 }));
    await expect(runner.run([target('a')], options, work)).rejects.toMatchObject({ kind: 'rate_limit' });
    await expect(runner.run([target('a')], options, work)).rejects.toMatchObject({ kind: 'rate_limit' });
    expect(work).toHaveBeenCalledTimes(1);
    expect(runner.health('a').status).toBe('rate_limited');
  });

  it('keeps to the concurrency and per-minute limits', async () => {
    const { runner } = setup();
    let active = 0;
    let most = 0;
    const work = async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return { value: true };
    };
    await Promise.all(Array.from({ length: 6 }, () => runner.run([target('a', { maxConcurrency: 2 })], options, work)));
    expect(most).toBe(2);
    const limited = target('b', { requestsPerMinute: 1 });
    await runner.run([limited], options, work);
    await expect(runner.run([limited], options, work)).rejects.toMatchObject({ kind: 'rate_limit' });
  });
});
