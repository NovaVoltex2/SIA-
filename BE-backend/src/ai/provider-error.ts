export const PROVIDER_ERROR_KINDS = [
  'auth', // key missing, wrong or without permission
  'quota', // out of credit
  'rate_limit',
  'timeout',
  'unavailable', // unreachable, or a 5xx
  'model_not_found',
  'invalid_request',
  'bad_response', // not what the API or the schema promises
  'refused', // the provider's safety system declined
  'aborted', // our caller gave up
] as const;
export type ProviderErrorKind = (typeof PROVIDER_ERROR_KINDS)[number];

const TEXT: Record<ProviderErrorKind, string> = {
  auth: 'refused the API key',
  quota: 'has no credit left for this key',
  rate_limit: 'is limiting our requests',
  timeout: 'took too long to answer',
  unavailable: 'is not reachable',
  model_not_found: "doesn't offer this model to this key",
  invalid_request: 'refused the request',
  bad_response: 'sent an answer that could not be used',
  refused: 'declined to answer',
  aborted: 'was no longer needed',
};

/**
 * Any provider's failure in one shape. The message is ours, never the provider's text: that can
 * quote the prompt or the key.
 */
export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly provider: string;
  readonly status?: number;
  /** What the provider asked us to wait. */
  readonly retryAfterMs?: number;

  constructor(kind: ProviderErrorKind, provider: string, extra: { status?: number; retryAfterMs?: number; message?: string } = {}) {
    super(extra.message ?? `${provider} ${TEXT[kind]}${extra.status ? ` (HTTP ${extra.status})` : ''}`);
    this.name = 'ProviderError';
    this.kind = kind;
    this.provider = provider;
    if (extra.status !== undefined) this.status = extra.status;
    if (extra.retryAfterMs !== undefined) this.retryAfterMs = extra.retryAfterMs;
  }
}

export function kindOfStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'quota';
  if (status === 404) return 'model_not_found';
  if (status === 408) return 'timeout';
  if (status === 429) return 'rate_limit';
  return status >= 500 ? 'unavailable' : 'invalid_request';
}

/** `Retry-After`: seconds or a date. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined;
}

/** Errors of vendor SDKs (they carry `status`), of `fetch`, of JSON and of schema validation. */
export function toProviderError(error: unknown, provider: string, signal?: AbortSignal): ProviderError {
  if (signal?.aborted) {
    const reason: unknown = signal.reason;
    if (reason instanceof ProviderError) return reason;
    return new ProviderError(/Timeout/.test((reason as Error | undefined)?.name ?? '') ? 'timeout' : 'aborted', provider);
  }
  if (error instanceof ProviderError) return error;
  const { status, headers, name } = (error ?? {}) as { status?: unknown; headers?: unknown; name?: string };
  if (typeof status === 'number' && status >= 400) {
    const wait = headers instanceof Headers ? retryAfterMs(headers.get('retry-after')) : undefined;
    return new ProviderError(kindOfStatus(status), provider, { status, ...(wait !== undefined && { retryAfterMs: wait }) });
  }
  if (name === 'TimeoutError') return new ProviderError('timeout', provider);
  if (name === 'ZodError' || name === 'SyntaxError' || name === 'OutputParserException') return new ProviderError('bad_response', provider);
  if (name === 'TypeError' || name === 'APIConnectionError' || name === 'APIConnectionTimeoutError') return new ProviderError('unavailable', provider);
  return new ProviderError('bad_response', provider);
}
