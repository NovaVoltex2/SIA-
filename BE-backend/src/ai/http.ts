import type { ProviderConfig } from './ai.types.js';
import { kindOfStatus, ProviderError, retryAfterMs } from './provider-error.js';

export interface ProviderRequest {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  /** Sent as JSON, unless it is a form. */
  body?: unknown;
  signal: AbortSignal;
}

/** One call to a provider's REST API. Failures become ProviderErrors without the provider's own text. */
export async function providerFetch(provider: ProviderConfig, path: string, request: ProviderRequest): Promise<Response> {
  const form = request.body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${provider.baseUrl}${path}`, {
      method: request.method ?? 'POST',
      headers: { ...(request.body !== undefined && !form && { 'content-type': 'application/json' }), ...request.headers },
      ...(request.body !== undefined && { body: form ? (request.body as FormData) : JSON.stringify(request.body) }),
      // A redirect could carry the key and the prompt to another host.
      redirect: 'error',
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal.aborted) throw error;
    throw new ProviderError('unavailable', provider.name);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const wait = retryAfterMs(response.headers.get('retry-after'));
    throw new ProviderError(kindOfStatus(response.status), provider.name, {
      status: response.status,
      ...(wait !== undefined && { retryAfterMs: wait }),
    });
  }
  return response;
}

export async function providerJson<T>(provider: ProviderConfig, path: string, request: ProviderRequest): Promise<T> {
  const response = await providerFetch(provider, path, request);
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (request.signal.aborted) throw error;
    throw new ProviderError('bad_response', provider.name);
  }
}

export const bearer = (provider: ProviderConfig): Record<string, string> =>
  provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {};

/** The `data:` payloads of a server-sent event stream, whatever way the network cuts it. */
export async function* sseData(response: Response): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = '';
  const data = (line: string) => (line.startsWith('data:') ? line.slice(5).trim() : '');
  for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(bytes, { stream: true });
    const lines = pending.split(/\r?\n/);
    pending = lines.pop()!;
    for (const line of lines) if (data(line)) yield data(line);
  }
  if (data(pending)) yield data(pending);
}
