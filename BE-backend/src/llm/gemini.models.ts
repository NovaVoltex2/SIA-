import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from '@langchain/core/messages';
import { ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings } from '@langchain/google-genai';
import type { z } from 'zod';
import {
  ChatModel,
  EmbeddingModel,
  type ChatResult,
  type ProviderChatRequest,
  type StructuredResult,
  type TokenUsage,
} from './llm.types.js';
import { estimateTokens } from './text.js';

/** The request as chat messages: guardrails, earlier turns, then context and the student's text. */
export function toMessages(request: ProviderChatRequest): BaseMessage[] {
  const messages: BaseMessage[] = [new SystemMessage(request.system)];
  for (const turn of request.history ?? []) {
    messages.push(turn.role === 'student' ? new HumanMessage(turn.content) : new AIMessage(turn.content));
  }
  const body = request.context ? `${request.context}\n\nStudent message:\n${request.input}` : request.input;
  messages.push(new HumanMessage(body));
  return messages;
}

function usageFrom(message: unknown, request: ProviderChatRequest, output: string): TokenUsage {
  const metadata = (message as { usage_metadata?: { input_tokens?: number; output_tokens?: number } } | undefined)
    ?.usage_metadata;
  return {
    inputTokens: metadata?.input_tokens ?? estimateTokens(JSON.stringify(toMessages(request).map((m) => m.content))),
    outputTokens: metadata?.output_tokens ?? estimateTokens(output),
  };
}

/** Gemini chat through LangChain (`@langchain/google-genai`). Retries are off: the caller's timeout rules. */
export class GeminiChatModel extends ChatModel {
  readonly provider = 'gemini' as const;

  constructor(
    readonly modelName: string,
    private readonly apiKey: string,
  ) {
    super();
  }

  private client(maxOutputTokens: number) {
    return new ChatGoogleGenerativeAI({
      model: this.modelName,
      apiKey: this.apiKey,
      maxOutputTokens,
      temperature: 0.2,
      maxRetries: 1,
    });
  }

  async generate(request: ProviderChatRequest): Promise<ChatResult> {
    const message = await this.client(request.maxOutputTokens).invoke(toMessages(request), {
      signal: request.signal,
    });
    const text = typeof message.content === 'string' ? message.content : message.text;
    return { text, usage: usageFrom(message, request, text) };
  }

  async generateStructured<T extends Record<string, unknown>>(
    request: ProviderChatRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredResult<T>> {
    const runnable = this.client(request.maxOutputTokens).withStructuredOutput(schema as any, {
      name: request.task,
      includeRaw: true,
    });
    const result = (await runnable.invoke(toMessages(request), { signal: request.signal })) as {
      raw: unknown;
      parsed: unknown;
    };
    const value = schema.parse(result.parsed);
    return { value, usage: usageFrom(result.raw, request, JSON.stringify(value)) };
  }

  async *stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage }> {
    const stream = await this.client(request.maxOutputTokens).stream(toMessages(request), {
      signal: request.signal,
    });
    let output = '';
    let last: unknown;
    for await (const chunk of stream) {
      const text = typeof chunk.content === 'string' ? chunk.content : chunk.text;
      if (chunk.usage_metadata) last = chunk;
      if (text) {
        output += text;
        yield text;
      }
    }
    yield { usage: usageFrom(last, request, output) };
  }
}

/** Gemini embeddings, with the vector size fixed to EMBEDDING_DIMENSIONS. */
export class GeminiEmbeddingModel extends EmbeddingModel {
  readonly provider = 'gemini' as const;
  private readonly documents: GoogleGenerativeAIEmbeddings;
  private readonly queries: GoogleGenerativeAIEmbeddings;

  constructor(
    readonly modelName: string,
    readonly dimensions: number,
    apiKey: string,
  ) {
    super();
    const common = { model: modelName, apiKey, outputDimensionality: dimensions, maxRetries: 1 };
    this.documents = new GoogleGenerativeAIEmbeddings({ ...common, taskType: 'RETRIEVAL_DOCUMENT' as any });
    this.queries = new GoogleGenerativeAIEmbeddings({ ...common, taskType: 'RETRIEVAL_QUERY' as any });
  }

  async embedDocuments(texts: string[], signal: AbortSignal): Promise<number[][]> {
    return abortable(this.documents.embedDocuments(texts), signal);
  }

  async embedQuery(text: string, signal: AbortSignal): Promise<number[]> {
    return abortable(this.queries.embedQuery(text), signal);
  }
}

/** The embeddings client takes no signal: stop waiting when it aborts. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
