import { type Endpoint, isProbe } from './endpoints';
import { redact, startEntry, updateEntry } from './log';

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api/v1').replace(/\/$/, '');
const SERVER_ROOT = new URL(API_BASE_URL).origin;

/** The backend's one error body: { statusCode, error, message, path, requestId, timestamp }. */
export class ApiError extends Error {
  constructor(
    /** 0 when no response arrived. */
    readonly status: number,
    readonly error: string,
    readonly messages: string[],
    readonly requestId?: string,
  ) {
    super(messages.join('\n'));
  }
}

// ── Tokens ──────────────────────────────────────────────────────────────────
// Kept per browser tab, so two tabs can be two different accounts. Good enough for a demo only.

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

const STORAGE_KEY = 'sia-demo-tokens';
let tokens: Tokens | null = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Tokens | null;
let onSignedOut: () => void = () => {};

export const getTokens = () => tokens;
export function setTokens(next: Tokens | null) {
  tokens = next && { accessToken: next.accessToken, refreshToken: next.refreshToken, expiresIn: next.expiresIn };
  if (tokens) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
  else sessionStorage.removeItem(STORAGE_KEY);
}
/** Called when the session can't be renewed. */
export function setSignedOutHandler(handler: () => void) {
  onSignedOut = handler;
}

let refreshing: Promise<void> | null = null;

/** One refresh at a time: a refresh token works once, and reusing it ends the whole sign-in. */
export function refreshTokens(): Promise<void> {
  refreshing ??= (async () => {
    try {
      const refreshToken = tokens?.refreshToken;
      if (!refreshToken) throw new ApiError(401, 'Unauthorized', ['You are signed out. Sign in again.']);
      setTokens(await call<Tokens>('POST /auth/refresh', { body: { refreshToken }, auth: false }));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setTokens(null);
        onSignedOut();
      }
      throw error;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

// ── Calls ───────────────────────────────────────────────────────────────────

export interface CallOptions {
  params?: Record<string, string>;
  /** Empty values are left out. */
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** false: public endpoint, no token sent and no refresh on 401. */
  auth?: boolean;
  signal?: AbortSignal;
}

function buildUrl(endpoint: Endpoint, { params = {}, query = {} }: CallOptions) {
  const path = endpoint.split(' ')[1].replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name]));
  const url = new URL((isProbe(endpoint) ? SERVER_ROOT : API_BASE_URL) + path);
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  }
  return url;
}

/** Sends the request and returns the response with its log entry still open. */
async function send(endpoint: Endpoint, options: CallOptions, retried = false): Promise<{ res: Response; logId: number }> {
  const { body, auth = true, signal } = options;
  const url = buildUrl(endpoint, options);
  const method = endpoint.split(' ')[0];
  const started = performance.now();
  const logId = startEntry({ endpoint, method, url: url.pathname + url.search, request: redact(body) });

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      signal,
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(auth && tokens && { authorization: `Bearer ${tokens.accessToken}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  } catch (cause) {
    const aborted = signal?.aborted;
    const message = aborted ? 'Cancelled by the portal' : `No answer from ${url.origin}. Check that the backend is running and allows this address (CORS_ORIGINS).`;
    updateEntry(logId, { status: 0, durationMs: performance.now() - started, response: message });
    if (aborted) throw cause;
    throw new ApiError(0, 'No answer', [message]);
  }

  updateEntry(logId, {
    status: res.status,
    durationMs: performance.now() - started,
    requestId: res.headers.get('x-request-id') ?? undefined,
  });

  if (!res.ok) {
    const error = await toApiError(res, logId);
    // An expired access token: renew it once and repeat the call.
    if (res.status === 401 && auth && !retried && tokens) {
      await refreshTokens();
      return send(endpoint, options, true);
    }
    throw error;
  }
  return { res, logId };
}

async function toApiError(res: Response, logId: number) {
  const text = await res.text();
  let body: { error?: string; message?: string | string[]; requestId?: string } = {};
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: a proxy or another server answered.
  }
  updateEntry(logId, { response: redact(Object.keys(body).length ? body : text) });
  const messages = [body.message ?? (text.slice(0, 200) || res.statusText)].flat();
  const retryAfter = res.headers.get('retry-after');
  if (res.status === 429 && retryAfter) messages.push(`Try again in ${retryAfter} seconds.`);
  return new ApiError(res.status, body.error ?? res.statusText, messages, body.requestId);
}

export async function call<T = void>(endpoint: Endpoint, options: CallOptions = {}): Promise<T> {
  const { res, logId } = await send(endpoint, options);
  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : undefined;
  updateEntry(logId, { response: data === undefined ? '(empty)' : redact(data) });
  return data as T;
}

/** Saves a file the API answers with. */
export async function download(endpoint: Endpoint, options: CallOptions = {}): Promise<void> {
  const { res, logId } = await send(endpoint, options);
  const blob = await res.blob();
  updateEntry(logId, { response: `${blob.type}, ${blob.size} bytes` });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = /filename="?([^";]+)/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'download';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

/** Reads a server-sent event stream until it ends. */
export async function stream(
  endpoint: Endpoint,
  options: CallOptions,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  const started = performance.now();
  const { res, logId } = await send(endpoint, options);
  const events: { event: string; data: unknown }[] = [];
  updateEntry(logId, { streaming: true });
  try {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop()!;
      for (const block of blocks) {
        const event = /^event: ?(.*)$/m.exec(block)?.[1].trim() ?? 'message';
        const text = [...block.matchAll(/^data: ?(.*)$/gm)].map((match) => match[1]).join('\n');
        if (!text) continue;
        const data = JSON.parse(text) as unknown;
        if (event !== 'ping') {
          events.push({ event, data: redact(data) });
          updateEntry(logId, { response: events.slice(-100) });
        }
        onEvent(event, data);
      }
    }
  } finally {
    updateEntry(logId, { streaming: false, durationMs: performance.now() - started });
  }
}

/** Uploads straight to the file bucket with the signed request the API returned. */
export async function uploadToStorage(upload: { url: string; method: string; headers: Record<string, string> }, file: File) {
  const started = performance.now();
  const url = upload.url.split('?')[0];
  const logId = startEntry({ endpoint: 'storage', method: upload.method, url, request: `${file.type}, ${file.size} bytes` });
  // The browser sets these itself and refuses to have them set.
  const headers = Object.fromEntries(Object.entries(upload.headers).filter(([key]) => !/^(content-length|host)$/i.test(key)));
  try {
    const res = await fetch(upload.url, { method: upload.method, headers, body: file });
    const text = await res.text();
    updateEntry(logId, { status: res.status, durationMs: performance.now() - started, response: text || '(empty)' });
    if (!res.ok) throw new ApiError(res.status, 'Storage refused the file', [`The file storage answered ${res.status}.`]);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const message = `No answer from the file storage at ${new URL(upload.url).origin}. Check that it is running and allows this address.`;
    updateEntry(logId, { status: 0, durationMs: performance.now() - started, response: message });
    throw new ApiError(0, 'No answer', [message]);
  }
}
