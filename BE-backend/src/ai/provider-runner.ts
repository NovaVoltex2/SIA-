import { Logger } from '@nestjs/common';
import { setTimeout as sleep } from 'node:timers/promises';
import type { TokenUsage } from '../llm/llm.types.js';
import type { Capability, CapabilityClients, ModelParameters, ModelPrice, ModelSpec, ProviderConfig } from './ai.types.js';
import { ProviderError, toProviderError, type ProviderErrorKind } from './provider-error.js';

/** One provider and model ready to be called. */
export interface RunTarget<C extends Capability = Capability> {
  provider: ProviderConfig;
  model: ModelSpec;
  client: CapabilityClients[C];
  /** The route's settings for this model. */
  parameters?: ModelParameters;
  /** For all attempts on this target together. */
  timeoutMs: number;
}

/** What one attempt did, for the usage counters. Never holds content. */
export interface AttemptRecord {
  capability: Capability;
  task: string;
  provider: string;
  model: string;
  outcome: 'ok' | ProviderErrorKind;
  latencyMs: number;
  usage: TokenUsage;
  fallback: boolean;
  price?: ModelPrice;
}

export interface RunOptions {
  capability: Capability;
  /** What the call is for (`answer`, `knowledge`...), for the usage counters. */
  task: string;
  signal?: AbortSignal;
  /** False when a second call could charge or create twice (speech, images): one attempt only. */
  repeatable?: boolean;
}

export interface RunResult<T> {
  value: T;
  usage?: TokenUsage;
  servedBy: { provider: string; model: string; fallback: boolean };
}

type Outcome<T> = { value: T; usage?: TokenUsage };

const NO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0 };
const ATTEMPTS = 2;
const BACKOFF_MS = 300;
/** Longest pause worth making a student wait for; beyond it, fail (or fall back) at once. */
const MAX_WAIT_MS = 3000;
/** Failures in a row that make a provider count as down, and for how long it is then left alone. */
export const OUTAGE_AFTER = 5;
export const OUTAGE_MS = 30_000;
const MAX_BLOCK_MS = 60_000;

/** Worth a second attempt: the request was fine, the provider wasn't. */
const RETRYABLE = new Set<ProviderErrorKind>(['rate_limit', 'unavailable']);
/** The provider can't serve us. A refusal or a bad request is an answer: asking another model would hide it. */
const FALLBACK = new Set<ProviderErrorKind>(['auth', 'quota', 'rate_limit', 'timeout', 'unavailable', 'model_not_found']);
const OUTAGE = new Set<ProviderErrorKind>(['timeout', 'unavailable']);

/** What we know about a provider, per app instance. Each has its own, so one failing leaves the others alone. */
interface ProviderState {
  active: number;
  waiting: (() => void)[];
  /** Start times of the last minute's requests. */
  recent: number[];
  failures: number;
  downUntil: number;
  /** The provider asked us to wait until then. */
  blockedUntil: number;
  lastError?: { kind: ProviderErrorKind; at: Date };
}

/**
 * Every provider call goes through here: time limit, concurrency and request-rate limits, one
 * careful retry, a pause for providers that are down, then the route's fallbacks, in order. The
 * targets were checked for compatibility before they got here (AiRegistry).
 */
export class ProviderRunner {
  private readonly logger = new Logger(ProviderRunner.name);
  private readonly states = new Map<string, ProviderState>();

  constructor(private readonly record: (attempt: AttemptRecord) => void = () => undefined) {}

  async run<C extends Capability, T>(
    targets: RunTarget<C>[],
    options: RunOptions,
    work: (client: CapabilityClients[C], signal: AbortSignal, target: RunTarget<C>) => Promise<Outcome<T>>,
  ): Promise<RunResult<T>> {
    let result: RunResult<T> | undefined;
    // To the end, never an early return: that would look like the caller giving up.
    for await (const { chunk, servedBy } of this.attempts(targets, options, async function* (client, signal, target) {
      yield { result: await work(client, signal, target) };
    })) {
      if ('result' in chunk) result = { ...chunk.result, servedBy };
    }
    return result!;
  }

  /** Like `run` for text as it is written. After the first piece there is no way back: no retry, no fallback. */
  async *stream<C extends Capability>(
    targets: RunTarget<C>[],
    options: RunOptions,
    work: (client: CapabilityClients[C], signal: AbortSignal, target: RunTarget<C>) => AsyncIterable<string | { usage: TokenUsage }>,
  ): AsyncGenerator<string | { usage: TokenUsage; servedBy: RunResult<never>['servedBy'] }> {
    for await (const { chunk, servedBy } of this.attempts(targets, options, async function* (client, signal, target) {
      for await (const part of work(client, signal, target)) yield typeof part === 'string' ? { text: part } : { result: { value: null, usage: part.usage } };
    })) {
      if ('text' in chunk) yield chunk.text;
      else yield { usage: chunk.result.usage ?? NO_USAGE, servedBy };
    }
  }

  /** How a provider has been doing for this app instance. */
  health(provider: string) {
    const state = this.state(provider);
    const now = Date.now();
    return {
      status: state.downUntil > now ? ('down' as const) : state.blockedUntil > now ? ('rate_limited' as const) : ('ok' as const),
      activeCalls: state.active,
      ...(state.lastError && { lastError: state.lastError }),
    };
  }

  private async *attempts<C extends Capability, T>(
    targets: RunTarget<C>[],
    options: RunOptions,
    work: (client: CapabilityClients[C], signal: AbortSignal, target: RunTarget<C>) => AsyncGenerator<{ text: string } | { result: Outcome<T> }>,
  ) {
    for (const [index, target] of targets.entries()) {
      const name = target.provider.name;
      const servedBy = { provider: name, model: target.model.name, fallback: index > 0 };
      const deadline = AbortSignal.timeout(target.timeoutMs);
      const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
      let failure: ProviderError | undefined;
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        let begun = false;
        const release = await this.enter(target.provider, signal).catch((error: ProviderError) => void (failure = error));
        if (!release) break;
        const started = Date.now();
        let usage = NO_USAGE;
        let outcome: AttemptRecord['outcome'] = 'aborted';
        try {
          for await (const chunk of work(target.client, signal, target)) {
            begun = true;
            if ('result' in chunk) usage = chunk.result.usage ?? NO_USAGE;
            yield { chunk, servedBy };
          }
          outcome = 'ok';
          return;
        } catch (error) {
          failure = toProviderError(error, name, signal);
          outcome = failure.kind;
        } finally {
          release();
          this.settle(name, outcome, failure);
          this.record({
            capability: options.capability,
            task: options.task,
            provider: name,
            model: target.model.name,
            outcome,
            latencyMs: Date.now() - started,
            usage,
            fallback: index > 0,
            ...(target.model.price && { price: target.model.price }),
          });
        }
        if (begun) throw failure;
        const pause = failure.retryAfterMs ?? BACKOFF_MS * 2 ** (attempt - 1) * (1 + Math.random());
        if (options.repeatable === false || attempt === ATTEMPTS || !RETRYABLE.has(failure.kind) || pause > MAX_WAIT_MS) break;
        await sleep(pause, undefined, { signal }).catch(() => undefined);
        if (signal.aborted) break;
      }
      const next = targets[index + 1];
      if (!failure || options.signal?.aborted || !next || !FALLBACK.has(failure.kind)) {
        throw failure ?? new ProviderError('unavailable', name);
      }
      this.logger.warn(`${failure.message}: ${options.capability} falls back to ${next.provider.name}/${next.model.name}`);
    }
  }

  /** Waits for a free slot. Rejects with a ProviderError when the provider is better left alone. */
  private async enter(provider: ProviderConfig, signal: AbortSignal): Promise<() => void> {
    const state = this.state(provider.name);
    if (state.downUntil > Date.now()) throw new ProviderError('unavailable', provider.name, { message: `${provider.name} is paused after repeated failures` });
    const wait = Math.max(state.blockedUntil - Date.now(), this.rateWait(state, provider.requestsPerMinute));
    if (wait > MAX_WAIT_MS) throw new ProviderError('rate_limit', provider.name, { retryAfterMs: wait });
    if (wait > 0) await sleep(wait, undefined, { signal }).catch(() => undefined);
    while (state.active >= provider.maxConcurrency && !signal.aborted) {
      await new Promise<void>((resolve) => {
        const done = () => {
          signal.removeEventListener('abort', done);
          state.waiting = state.waiting.filter((waiter) => waiter !== done);
          resolve();
        };
        state.waiting.push(done);
        signal.addEventListener('abort', done, { once: true });
      });
    }
    if (signal.aborted) {
      // The free slot this one was woken for goes to the next in line.
      if (state.active < provider.maxConcurrency) state.waiting[0]?.();
      // Our own queue, not the provider: doesn't count as an outage.
      const { kind } = toProviderError(undefined, provider.name, signal);
      throw new ProviderError(kind === 'timeout' ? 'rate_limit' : kind, provider.name, { message: `${provider.name}: too many calls at once` });
    }
    state.active++;
    state.recent.push(Date.now());
    return () => {
      state.active--;
      state.waiting[0]?.();
    };
  }

  private rateWait(state: ProviderState, perMinute?: number): number {
    const now = Date.now();
    state.recent = state.recent.filter((at) => at > now - 60_000);
    return perMinute && state.recent.length >= perMinute ? state.recent[state.recent.length - perMinute] + 60_000 - now : 0;
  }

  private settle(name: string, outcome: AttemptRecord['outcome'], failure?: ProviderError) {
    const state = this.state(name);
    if (outcome === 'aborted') return;
    if (outcome === 'ok' || !failure) {
      state.failures = 0;
      return;
    }
    state.lastError = { kind: failure.kind, at: new Date() };
    if (failure.kind === 'rate_limit' && failure.retryAfterMs) {
      state.blockedUntil = Date.now() + Math.min(failure.retryAfterMs, MAX_BLOCK_MS);
    }
    if (failure.kind === 'auth' || failure.kind === 'quota') this.logger.error(failure.message);
    // One more failure after the pause is enough to start another.
    state.failures = OUTAGE.has(failure.kind) ? state.failures + 1 : 0;
    if (state.failures >= OUTAGE_AFTER) {
      state.downUntil = Date.now() + OUTAGE_MS;
      state.failures = OUTAGE_AFTER - 1;
      this.logger.error(`${name} failed ${OUTAGE_AFTER} times in a row (${failure.kind}): pausing it for ${OUTAGE_MS / 1000}s`);
    }
  }

  private state(name: string): ProviderState {
    let state = this.states.get(name);
    if (!state) this.states.set(name, (state = { active: 0, waiting: [], recent: [], failures: 0, downUntil: 0, blockedUntil: 0 }));
    return state;
  }
}
