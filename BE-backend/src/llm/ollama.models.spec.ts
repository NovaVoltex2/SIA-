import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderChatRequest } from './llm.types.js';
import { OllamaChatModel, OllamaEmbeddingModel, ollamaProblem, type OllamaOptions } from './ollama.models.js';
import { safetyOutputSchema } from './tasks.js';

let server: Server;
let options: OllamaOptions;
let calls: { url?: string; body: any }[] = [];
/** What the stub answers next: status and raw body chunks. */
let answer: { status?: number; chunks: string[]; hang?: boolean };

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let raw = '';
    for await (const part of req) raw += part;
    calls.push({ url: req.url, body: raw ? JSON.parse(raw) : undefined });
    res.writeHead(answer.status ?? 200);
    res.flushHeaders();
    for (const chunk of answer.chunks) {
      res.write(chunk);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    if (!answer.hang) res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  options = {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    keepAlive: '10m',
    contextTokens: 4096,
    timeoutMs: 1000,
  };
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  calls = [];
});

const request = (extra: Partial<ProviderChatRequest> = {}): ProviderChatRequest => ({
  task: 'answer',
  system: 'Be kind.',
  input: 'And the deadline?',
  maxOutputTokens: 100,
  signal: new AbortController().signal,
  ...extra,
});
const reply = (content: string, extra = {}) => JSON.stringify({ message: { content }, done: true, ...extra });

describe('OllamaChatModel', () => {
  it('sends the conversation and the limits, and returns the text with its real usage', async () => {
    answer = { chunks: [reply('Friday.', { prompt_eval_count: 42, eval_count: 3 })] };
    const result = await new OllamaChatModel('m', options).generate(
      request({
        context: 'Sources: ...',
        history: [
          { role: 'student', content: 'Fee waiver?' },
          { role: 'assistant', content: 'Yes.' },
        ],
      }),
    );
    expect(result).toEqual({ text: 'Friday.', usage: { inputTokens: 42, outputTokens: 3 } });
    expect(calls[0]).toMatchObject({
      url: '/api/chat',
      body: {
        model: 'm',
        stream: false,
        think: false,
        keep_alive: '10m',
        options: { num_ctx: 4096, num_predict: 100 },
        messages: [
          { role: 'system', content: 'Be kind.' },
          { role: 'user', content: 'Fee waiver?' },
          { role: 'assistant', content: 'Yes.' },
          { role: 'user', content: 'Sources: ...\n\nStudent message:\nAnd the deadline?' },
        ],
      },
    });
  });

  it('constrains structured output to the schema and validates what comes back', async () => {
    const model = new OllamaChatModel('m', options);
    answer = { chunks: [reply('{"crisis":true,"reason":"medical"}')] };
    const { value } = await model.generateStructured(request({ task: 'safety' }), safetyOutputSchema);
    expect(value).toEqual({ crisis: true, reason: 'medical' });
    expect(calls[0].body.format).toMatchObject({ type: 'object', required: ['crisis', 'reason'] });
    expect(calls[0].body.messages[0].content).toContain('JSON schema');

    answer = { chunks: [reply('{"crisis":"maybe"}')] };
    await expect(model.generateStructured(request(), safetyOutputSchema)).rejects.toThrow();
    answer = { chunks: [reply('{"crisis":tr', { done_reason: 'length' })] };
    await expect(model.generateStructured(request(), safetyOutputSchema)).rejects.toThrow(/valid JSON \(length\)/);
  });

  it('streams text from lines cut anywhere, then the usage', async () => {
    const lines = `${JSON.stringify({ message: { content: 'Bon' } })}\n${JSON.stringify({ message: { content: 'jour' } })}\n${reply('', { prompt_eval_count: 5, eval_count: 2 })}\n`;
    answer = { chunks: [lines.slice(0, 20), lines.slice(20, 55), lines.slice(55)] };
    const seen: unknown[] = [];
    for await (const chunk of new OllamaChatModel('m', options).stream(request())) seen.push(chunk);
    expect(seen).toEqual(['Bon', 'jour', { usage: { inputTokens: 5, outputTokens: 2 } }]);
  });

  it('fails when the stream reports an error or stops early', async () => {
    const drain = async () => {
      for await (const _ of new OllamaChatModel('m', options).stream(request()));
    };
    answer = { chunks: ['{"error":"out of memory"}\n'] };
    await expect(drain()).rejects.toThrow(/out of memory/);
    answer = { chunks: ['{"message":{"content":"Bon"}}\n'] };
    await expect(drain()).rejects.toThrow(/before it was finished/);
  });

  it('reports a refused call, an unreachable server and an abort', async () => {
    answer = { status: 404, chunks: ['{"error":"model \'m\' not found"}'] };
    await expect(new OllamaChatModel('m', options).generate(request())).rejects.toThrow(/404: model 'm' not found/);
    const gone = new OllamaChatModel('m', { ...options, baseUrl: 'http://127.0.0.1:1' });
    await expect(gone.generate(request())).rejects.toThrow('Ollama is not reachable');
    answer = { chunks: ['{'], hang: true };
    const signal = AbortSignal.timeout(50);
    await expect(new OllamaChatModel('m', options).generate(request({ signal }))).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});

describe('OllamaEmbeddingModel', () => {
  const signal = new AbortController().signal;

  it('asks for the configured vector size, with the task on Qwen3 queries only', async () => {
    const model = new OllamaEmbeddingModel('qwen3-embedding:0.6b', 2, options);
    answer = { chunks: ['{"embeddings":[[1,0],[0,1]]}'] };
    expect(await model.embedDocuments(['a', 'b'], signal)).toEqual([[1, 0], [0, 1]]);
    expect(calls[0]).toMatchObject({ url: '/api/embed', body: { input: ['a', 'b'], dimensions: 2 } });
    answer = { chunks: ['{"embeddings":[[1,0]]}'] };
    await model.embedQuery('fees?', signal);
    expect(calls[1].body.input[0]).toMatch(/^Instruct: .*\nQuery: fees\?$/);
    await new OllamaEmbeddingModel('bge-m3', 2, options).embedQuery('fees?', signal);
    expect(calls[2].body.input).toEqual(['fees?']);
  });

  it('refuses vectors of another size and skips empty batches', async () => {
    answer = { chunks: ['{"embeddings":[[1,0,0]]}'] };
    const model = new OllamaEmbeddingModel('m', 2, options);
    await expect(model.embedQuery('x', signal)).rejects.toThrow(/EMBEDDING_DIMENSIONS/);
    calls = [];
    expect(await model.embedDocuments([], signal)).toEqual([]);
    expect(calls).toEqual([]);
  });
});

describe('ollamaProblem', () => {
  it('says whether the server runs and has the model', async () => {
    answer = { chunks: ['{"models":[{"name":"m:latest"},{"name":"q:2b"}]}'] };
    expect(await ollamaProblem(options, 'm')).toBeNull();
    expect(await ollamaProblem(options, 'q:2b')).toBeNull();
    expect(await ollamaProblem(options, 'q:4b')).toMatch(/ollama pull q:4b/);
    expect(await ollamaProblem({ baseUrl: 'http://127.0.0.1:1' }, 'm')).toMatch(/not reachable/);
  });
});
