import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { ProviderChatRequest } from '../../llm/llm.types.js';
import type { ModelFeatures, ProviderConfig } from '../ai.types.js';
import { ADAPTERS } from './index.js';

/** Every hosted API against a local stub: what is sent, and what is made of the replies. */
let server: Server;
let baseUrl: string;
let calls: { url?: string; method?: string; headers: any; body: any }[] = [];
let answer: { status?: number; headers?: Record<string, string>; body: string | Buffer };

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(part as Buffer);
    const raw = Buffer.concat(parts).toString();
    calls.push({ url: req.url, method: req.method, headers: req.headers, body: raw.startsWith('{') ? JSON.parse(raw) : raw });
    res.writeHead(answer.status ?? 200, { 'content-type': 'application/json', ...answer.headers });
    res.end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
beforeEach(() => void (calls = []));

const signal = new AbortController().signal;
const reply = (body: unknown, extra: Partial<typeof answer> = {}) => void (answer = { body: JSON.stringify(body), ...extra });
const provider = (adapter: string, options: Record<string, unknown> = {}): ProviderConfig => ({
  name: 'acme',
  label: 'Acme',
  adapter,
  builtIn: false,
  enabled: true,
  baseUrl,
  apiKey: 'sk-secret',
  maxConcurrency: 4,
  models: [],
  options,
});
const spec = (features: ModelFeatures = {}) => ({ name: 'm', capabilities: ['chat' as const], features });
const chat = (adapter: string, features: ModelFeatures, options = {}) =>
  ADAPTERS[adapter].clients.chat!(provider(adapter, options), spec(features), { dimensions: 2 });
const embedding = (adapter: string, features: ModelFeatures = {}) =>
  ADAPTERS[adapter].clients.embedding!(provider(adapter), spec(features), { dimensions: 2 });
const request = (extra: Partial<ProviderChatRequest> = {}): ProviderChatRequest => ({
  task: 'answer',
  system: 'Be kind.',
  input: 'And the deadline?',
  history: [
    { role: 'student', content: 'Fee waiver?' },
    { role: 'assistant', content: 'Yes.' },
  ],
  maxOutputTokens: 100,
  signal,
  ...extra,
});
const schema = z.object({ crisis: z.boolean(), reason: z.string().max(20) });

describe('openai_compatible', () => {
  const completion = (content: string, extra = {}) => ({ choices: [{ message: { content }, finish_reason: 'stop', ...extra }], usage: { prompt_tokens: 7, completion_tokens: 2 } });

  it('sends a conversation the way the provider wants it', async () => {
    reply(completion('Friday.'));
    const model = chat('openai_compatible', { structuredOutput: 'json_schema' }, { tokenParameter: 'max_completion_tokens' });
    expect(await model.generate(request({ parameters: { temperature: 0.4 } }))).toEqual({ text: 'Friday.', usage: { inputTokens: 7, outputTokens: 2 } });
    expect(calls[0]).toMatchObject({
      url: '/chat/completions',
      headers: { authorization: 'Bearer sk-secret' },
      body: {
        model: 'm',
        max_completion_tokens: 100,
        temperature: 0.4,
        messages: [
          { role: 'system', content: 'Be kind.' },
          { role: 'user', content: 'Fee waiver?' },
          { role: 'assistant', content: 'Yes.' },
          { role: 'user', content: 'And the deadline?' },
        ],
      },
    });
    expect(calls[0].body).not.toHaveProperty('max_tokens');
  });

  it('gives a model that thinks first more room, and no temperature', async () => {
    reply(completion('ok'));
    await chat('openai_compatible', { reasoningTokens: 1000 }, { temperature: 0.2 }).generate(request({ parameters: { effort: 'low' } }));
    expect(calls[0].body).toMatchObject({ max_tokens: 1100, reasoning_effort: 'low' });
    expect(calls[0].body).not.toHaveProperty('temperature');
  });

  it.each([
    ['json_schema', { type: 'json_schema' }],
    ['json_object', { type: 'json_object' }],
    ['prompt', undefined],
  ] as const)('asks for JSON through %s and always checks it', async (structuredOutput, format) => {
    const model = chat('openai_compatible', { structuredOutput });
    reply(completion('```json\n{"crisis":true,"reason":"medical"}\n```'));
    expect((await model.generateStructured(request(), schema)).value).toEqual({ crisis: true, reason: 'medical' });
    expect(calls[0].body.response_format?.type).toBe(format?.type);
    expect(calls[0].body.messages[0].content).toContain('JSON schema');
    reply(completion('{"crisis":"maybe"}'));
    await expect(model.generateStructured(request(), schema)).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('streams text and usage, and notices a stream cut short', async () => {
    const line = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
    const text = line({ choices: [{ delta: { content: 'Bon' } }] }) + line({ choices: [{ delta: { content: 'jour' }, finish_reason: 'stop' }] });
    const model = chat('openai_compatible', {}, { streamUsage: true });
    const drain = async () => {
      const seen: unknown[] = [];
      for await (const chunk of model.stream(request())) seen.push(chunk);
      return seen;
    };
    answer = { body: `${text}${line({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 2 } })}data: [DONE]\n\n` };
    expect(await drain()).toEqual(['Bon', 'jour', { usage: { inputTokens: 5, outputTokens: 2 } }]);
    expect(calls[0].body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    answer = { body: line({ choices: [{ delta: { content: 'Bon' } }] }) };
    await expect(drain()).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it("maps failures without repeating the provider's text", async () => {
    const model = chat('openai_compatible', {});
    for (const [status, kind] of [[401, 'auth'], [402, 'quota'], [404, 'model_not_found'], [400, 'invalid_request'], [503, 'unavailable']] as const) {
      reply({ error: 'key sk-secret is bad; prompt was: And the deadline?' }, { status });
      const error = await model.generate(request()).catch((caught: Error) => caught);
      expect(error).toMatchObject({ kind, status });
      expect((error as Error).message).not.toMatch(/sk-secret|deadline/);
    }
    reply({}, { status: 429, headers: { 'retry-after': '7' } });
    await expect(model.generate(request())).rejects.toMatchObject({ kind: 'rate_limit', retryAfterMs: 7000 });
    reply(completion('', { finish_reason: 'content_filter' }));
    await expect(model.generate(request())).rejects.toMatchObject({ kind: 'refused' });
  });

  it('refuses to follow a redirect with the key', async () => {
    reply({}, { status: 302, headers: { location: `${baseUrl}/elsewhere` } });
    await expect(chat('openai_compatible', {}).generate(request())).rejects.toMatchObject({ kind: 'unavailable' });
    expect(calls).toHaveLength(1);
  });

  it('puts vectors back in order and refuses ones of the wrong size', async () => {
    const report = vi.fn();
    reply({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }], usage: { prompt_tokens: 9 } });
    expect(await embedding('openai_compatible').embedDocuments(['a', 'b'], signal, report)).toEqual([[1, 0], [0, 1]]);
    expect(report).toHaveBeenCalledWith({ inputTokens: 9, outputTokens: 0 });
    expect(calls[0]).toMatchObject({ url: '/embeddings', body: { input: ['a', 'b'], dimensions: 2 } });
    reply({ data: [{ index: 0, embedding: [1, 0, 0] }] });
    await expect(embedding('openai_compatible', { dimensions: [2] }).embedQuery('a', signal)).rejects.toMatchObject({ kind: 'bad_response' });
    expect(calls[1].body).not.toHaveProperty('dimensions');
  });

  it('covers speech and images', async () => {
    const { clients } = ADAPTERS.openai_compatible;
    const [config, model] = [provider('openai_compatible'), spec({ vision: true })];
    const file = { data: new Uint8Array([1, 2]), mimeType: 'audio/ogg' };
    reply({ text: 'bonjour' });
    expect(await clients.speech_to_text!(config, model, { dimensions: 2 }).transcribe({ ...file, language: 'fr' }, signal)).toBe('bonjour');
    expect(calls[0].body).toMatch(/audio\.ogg[\s\S]*fr/);
    answer = { body: Buffer.from([9]), headers: { 'content-type': 'audio/mpeg' } };
    expect(await clients.text_to_speech!(config, model, { dimensions: 2 }).speak('Hi', { voice: 'nova' }, signal)).toEqual({ data: new Uint8Array([9]), mimeType: 'audio/mpeg' });
    reply(completion('A form.'));
    expect((await clients.image_understanding!(config, model, { dimensions: 2 }).describe({ ...file, mimeType: 'image/png' }, 'What?', 50, signal)).text).toBe('A form.');
    expect(calls[2].body.messages[0].content[1].image_url.url).toBe('data:image/png;base64,AQI=');
    reply({ data: [{ b64_json: 'AQI=' }] });
    expect((await clients.image_generation!(config, model, { dimensions: 2 }).generate('A desk', signal)).image).toEqual({ data: new Uint8Array([1, 2]), mimeType: 'image/png' });
  });

  it('lists models to check a key, or says it cannot tell', async () => {
    reply({ data: [{ id: 'm' }] });
    expect(await ADAPTERS.openai_compatible.check(provider('openai_compatible'), signal)).toEqual(['m']);
    reply({}, { status: 404 });
    expect(await ADAPTERS.openai_compatible.check(provider('openai_compatible'), signal)).toBeNull();
    reply({}, { status: 401 });
    await expect(ADAPTERS.openai_compatible.check(provider('openai_compatible'), signal)).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('anthropic', () => {
  const message = (text: string, stop_reason = 'end_turn') => ({
    id: 'x',
    type: 'message',
    role: 'assistant',
    model: 'm',
    content: [{ type: 'text', text }],
    stop_reason,
    usage: { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 2 },
  });

  it('sends the system text apart, room for thinking, and no temperature', async () => {
    reply(message('Friday.'));
    const model = chat('anthropic', { reasoningTokens: 1000 });
    expect(await model.generate(request({ parameters: { temperature: 1 } }))).toEqual({ text: 'Friday.', usage: { inputTokens: 7, outputTokens: 3 } });
    expect(calls[0]).toMatchObject({
      url: '/v1/messages',
      headers: { authorization: 'Bearer sk-secret' },
      body: { system: 'Be kind.', max_tokens: 1100, output_config: { effort: 'low' } },
    });
    expect(calls[0].body.messages.map(({ role }: { role: string }) => role)).toEqual(['user', 'assistant', 'user']);
    expect(calls[0].body).not.toHaveProperty('temperature');
  });

  it('only accepts complete structured answers, and reports a refusal as one', async () => {
    const model = chat('anthropic', {});
    reply(message('{"crisis":false,"reason":"none"}'));
    expect((await model.generateStructured(request(), schema)).value).toEqual({ crisis: false, reason: 'none' });
    expect(calls[0].body.output_config.format.type).toBe('json_schema');
    reply(message('{"crisis":false,"reason":"none"}', 'max_tokens'));
    await expect(model.generateStructured(request(), schema)).rejects.toMatchObject({ kind: 'bad_response' });
    reply(message('', 'refusal'));
    await expect(model.generate(request())).rejects.toMatchObject({ kind: 'refused' });
  });

  it('streams text, then the usage', async () => {
    const event = (type: string, data = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    answer = {
      headers: { 'content-type': 'text/event-stream' },
      body: [
        event('message_start', { message: { ...message(''), content: [], stop_reason: null } }),
        event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
        event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Bonjour' } }),
        event('content_block_stop', { index: 0 }),
        event('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } }),
        event('message_stop'),
      ].join(''),
    };
    const seen: unknown[] = [];
    for await (const chunk of chat('anthropic', {}).stream(request())) seen.push(chunk);
    expect(seen).toEqual(['Bonjour', { usage: expect.objectContaining({ outputTokens: 4 }) }]);
  });
});

describe('cohere and tavily', () => {
  it('reranks, and refuses results that point nowhere', async () => {
    const client = ADAPTERS.cohere.clients.rerank!(provider('cohere'), spec(), { dimensions: 2 });
    reply({ results: [{ index: 1, relevance_score: 0.9 }] });
    expect(await client.rerank('q', ['a', 'b'], 1, signal)).toEqual({ results: [{ index: 1, score: 0.9 }] });
    expect(calls[0]).toMatchObject({ url: '/v2/rerank', body: { model: 'm', query: 'q', documents: ['a', 'b'], top_n: 1 } });
    reply({ results: [{ index: 5, relevance_score: 0.9 }] });
    await expect(client.rerank('q', ['a', 'b'], 1, signal)).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('embeds questions and documents differently', async () => {
    reply({ embeddings: { float: [[1, 0]] } });
    await embedding('cohere').embedDocuments(['a'], signal);
    await embedding('cohere').embedQuery('a', signal);
    expect(calls.map(({ body }) => body.input_type)).toEqual(['search_document', 'search_query']);
    expect(calls[0].body).toMatchObject({ output_dimension: 2, embedding_types: ['float'] });
  });

  it('searches the web', async () => {
    reply({ results: [{ title: 'T', url: 'https://example.org', content: 'C', score: 0.5, raw_content: null }] });
    const client = ADAPTERS.tavily.clients.web_search!(provider('tavily'), { ...spec(), name: 'basic' }, { dimensions: 2 });
    expect(await client.search({ query: 'q', limit: 3, domains: ['example.org'] }, signal)).toEqual([{ title: 'T', url: 'https://example.org', content: 'C', score: 0.5 }]);
    expect(calls[0].body).toEqual({ query: 'q', search_depth: 'basic', max_results: 3, include_domains: ['example.org'] });
  });
});
