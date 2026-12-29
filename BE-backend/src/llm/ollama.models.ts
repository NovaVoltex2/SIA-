import { z } from 'zod';
import { kindOfStatus, ProviderError, type ProviderErrorKind } from '../ai/provider-error.js';
import {
  ChatModel,
  EmbeddingModel,
  type ChatResult,
  type ProviderChatRequest,
  type StructuredResult,
  type TokenUsage,
  type UsageReport,
} from './llm.types.js';
import { estimateTokens } from './text.js';

/** How to reach a local Ollama server (https://docs.ollama.com/api), from OLLAMA_* variables. */
export interface OllamaOptions {
  baseUrl: string;
  /** How long Ollama keeps a model in memory after a call (`10m`, `0`, `-1`). */
  keepAlive: string;
  /** Context window in tokens: input and output together. Ollama silently cuts what doesn't fit. */
  contextTokens: number;
  /** Local models are slower than Gemini, so they have their own limit per call. */
  timeoutMs: number;
  /** The provider's name, when it isn't the preset (an admin may register several servers). */
  provider?: string;
}

/** An answer from Ollama that isn't a success. Its text never holds the prompt. */
export class OllamaError extends ProviderError {
  constructor(message: string, kind: ProviderErrorKind = 'bad_response', status?: number) {
    super(kind, 'ollama', { message, ...(status !== undefined && { status }) });
    this.name = 'OllamaError';
  }
}

interface OllamaChatReply {
  message?: { content?: string };
  done?: boolean;
  done_reason?: string;
  error?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

/** Chat with a local model through Ollama's REST API: nothing leaves the machine it runs on. */
export class OllamaChatModel extends ChatModel {
  readonly provider: string;
  override readonly timeoutMs: number;

  constructor(
    readonly modelName: string,
    private readonly options: OllamaOptions,
  ) {
    super();
    this.provider = options.provider ?? 'ollama';
    this.timeoutMs = options.timeoutMs;
  }

  async generate(request: ProviderChatRequest): Promise<ChatResult> {
    const reply = await this.chat(request);
    const text = reply.message?.content ?? '';
    return { text, usage: usageFrom(reply, request, text) };
  }

  async generateStructured<T extends Record<string, unknown>>(
    request: ProviderChatRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredResult<T>> {
    const { $schema: _, ...format } = z.toJSONSchema(schema) as Record<string, unknown>;
    // `format` constrains the output; the schema in the prompt tells the model what it means.
    const system = `${request.system}\n\nReply with JSON only, matching this JSON schema:\n${JSON.stringify(format)}`;
    const reply = await this.chat({ ...request, system }, format);
    const text = reply.message?.content ?? '';
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new OllamaError(`${this.modelName} did not return valid JSON (${reply.done_reason ?? 'unknown reason'})`);
    }
    return { value: valid(json, schema, this.modelName), usage: usageFrom(reply, request, text) };
  }

  async *stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage }> {
    const response = await post(this.options, '/api/chat', this.body(request, true), request.signal);
    let output = '';
    let last: OllamaChatReply = {};
    for await (const reply of jsonLines(response)) {
      if (reply.error) throw new OllamaError(`Ollama stopped: ${reply.error}`, 'unavailable');
      const text = reply.message?.content;
      if (text) {
        output += text;
        yield text;
      }
      if (reply.done) last = reply;
    }
    if (!last.done) throw new OllamaError('Ollama closed the answer before it was finished', 'unavailable');
    yield { usage: usageFrom(last, request, output) };
  }

  private async chat(request: ProviderChatRequest, format?: unknown): Promise<OllamaChatReply> {
    const response = await post(this.options, '/api/chat', this.body(request, false, format), request.signal);
    return (await response.json()) as OllamaChatReply;
  }

  private body(request: ProviderChatRequest, stream: boolean, format?: unknown) {
    const input = request.context ? `${request.context}\n\nStudent message:\n${request.input}` : request.input;
    return {
      model: this.modelName,
      messages: [
        { role: 'system', content: request.system },
        ...(request.history ?? []).map((turn) => ({
          role: turn.role === 'student' ? 'user' : 'assistant',
          content: turn.content,
        })),
        { role: 'user', content: input },
      ],
      stream,
      // Thinking models would spend the output limit before they answer.
      think: false,
      keep_alive: keepAlive(this.options.keepAlive),
      ...(format !== undefined && { format }),
      options: {
        temperature: request.parameters?.temperature ?? (format === undefined ? 0.2 : 0),
        num_ctx: this.options.contextTokens,
        num_predict: request.maxOutputTokens,
      },
    };
  }
}

/** Local embeddings through Ollama, cut to EMBEDDING_DIMENSIONS where the model supports it. */
export class OllamaEmbeddingModel extends EmbeddingModel {
  readonly provider: string;
  override readonly timeoutMs: number;

  constructor(
    readonly modelName: string,
    readonly dimensions: number,
    private readonly options: OllamaOptions,
  ) {
    super();
    this.provider = options.provider ?? 'ollama';
    this.timeoutMs = options.timeoutMs;
  }

  async embedDocuments(texts: string[], signal: AbortSignal, report?: UsageReport): Promise<number[][]> {
    return texts.length ? this.embed(texts, signal, report) : [];
  }

  async embedQuery(text: string, signal: AbortSignal, report?: UsageReport): Promise<number[]> {
    return (await this.embed([queryText(this.modelName, text)], signal, report))[0];
  }

  private async embed(input: string[], signal: AbortSignal, report?: UsageReport): Promise<number[][]> {
    const response = await post(
      this.options,
      '/api/embed',
      { model: this.modelName, input, dimensions: this.dimensions, keep_alive: keepAlive(this.options.keepAlive) },
      signal,
    );
    const { embeddings = [], prompt_eval_count: tokens } = (await response.json()) as { embeddings?: number[][]; prompt_eval_count?: number };
    if (tokens !== undefined) report?.({ inputTokens: tokens, outputTokens: 0 });
    if (embeddings.length !== input.length || embeddings.some((vector) => vector.length !== this.dimensions)) {
      throw new OllamaError(
        `${this.modelName} returned ${embeddings.length} vectors of ${embeddings[0]?.length ?? 0} numbers; ` +
          `expected ${input.length} of ${this.dimensions} (EMBEDDING_DIMENSIONS)`,
      );
    }
    return embeddings;
  }
}

/** Qwen3 embedding models expect the task with a query (not with documents). */
function queryText(model: string, text: string): string {
  return /(^|\/)qwen3-embedding(:|$)/.test(model)
    ? `Instruct: Given a student's question, retrieve passages of university documents that answer it\nQuery: ${text}`
    : text;
}

function valid<T>(json: unknown, schema: z.ZodType<T>, model: string): T {
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new OllamaError(`${model} did not follow the JSON schema`);
  return parsed.data;
}

/** Ollama reads a bare number as seconds, but only as a JSON number. */
function keepAlive(value: string): string | number {
  return /^-?\d+$/.test(value) ? Number(value) : value;
}

async function post(options: OllamaOptions, path: string, body: unknown, signal: AbortSignal): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${options.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new OllamaError('Ollama is not reachable', 'unavailable');
  }
  if (!response.ok) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    throw new OllamaError(`Ollama answered ${response.status}${error ? `: ${error.slice(0, 200)}` : ''}`, kindOfStatus(response.status), response.status);
  }
  return response;
}

/** A streamed reply: one JSON object per line, whatever way the network cuts it. */
async function* jsonLines(response: Response): AsyncGenerator<OllamaChatReply> {
  const decoder = new TextDecoder();
  let pending = '';
  for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
    pending += decoder.decode(bytes, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop()!;
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as OllamaChatReply;
  }
  if (pending.trim()) yield JSON.parse(pending) as OllamaChatReply;
}

function usageFrom(reply: OllamaChatReply, request: ProviderChatRequest, output: string): TokenUsage {
  const prompt = [request.system, request.context, request.input, ...(request.history ?? []).map((t) => t.content)].join('\n');
  return {
    inputTokens: reply.prompt_eval_count ?? estimateTokens(prompt),
    outputTokens: reply.eval_count ?? estimateTokens(output),
  };
}
