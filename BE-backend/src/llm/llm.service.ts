import { Inject, Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import { LLM_SETTINGS } from './llm.tokens.js';
import type { LlmSettings } from './llm.config.js';
import { ProviderError } from '../ai/provider-error.js';
import type { EmbeddingSpace } from '../ai/ai.types.js';
import {
  ChatModel,
  EmbeddingModel,
  LlmTimeoutError,
  type ChatRequest,
  type LlmCallRecord,
  type LlmTask,
  type ProviderChatRequest,
  type ServedBy,
  type TokenUsage,
} from './llm.types.js';
import { redactPii } from './redaction.js';
import { estimateTokens } from './text.js';
import type { TokenBudget } from './token-budget.js';

export interface LlmCallOptions {
  /** The turn's budget; without one, only the per-call limits apply. */
  budget?: TokenBudget;
  /** Names to redact as well (the student's own). */
  knownNames?: readonly string[];
  /** Each call made is appended here, to be stored with the assistant message. */
  records?: LlmCallRecord[];
}

/** A question's vector, with what it may be compared to and from which score on it counts. */
export interface QueryEmbedding {
  vector: number[];
  space: EmbeddingSpace;
  minScore?: number;
}

/**
 * The one way to the chat and embedding models, whoever provides them (src/ai decides). Every
 * chat call: redacts personal data from the student's text, trims the input to
 * LLM_MAX_INPUT_TOKENS, caps the output at LLM_MAX_OUTPUT_TOKENS, aborts after the provider's
 * time limit, charges the turn's token budget and records which model answered, and its usage.
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    private readonly chat: ChatModel,
    private readonly embeddings: EmbeddingModel,
    @Inject(LLM_SETTINGS) private readonly settings: LlmSettings,
  ) {}

  get chatModel() {
    return { provider: this.chat.provider, model: this.chat.modelName };
  }

  get embeddingModel() {
    return { provider: this.embeddings.provider, model: this.embeddings.modelName, dimensions: this.embeddings.dimensions };
  }

  /** The deployment's relevance threshold, for embedding models without their own. */
  get defaultMinScore() {
    return this.settings.ragMinScore;
  }

  /** The longest one chat call can take with the model in use now, its fallbacks included. */
  async chatTimeoutMs(): Promise<number> {
    return (await this.chat.current()).timeoutMs ?? this.settings.timeoutMs;
  }

  async complete(request: ChatRequest, options: LlmCallOptions = {}): Promise<string> {
    return this.call(request, options, async (prepared, chat) => {
      const result = await chat.generate(prepared);
      return { ...result, value: result.text };
    });
  }

  async structured<T extends Record<string, unknown>>(
    request: ChatRequest,
    schema: z.ZodType<T>,
    options: LlmCallOptions = {},
  ): Promise<T> {
    return this.call(request, options, (prepared, chat) => chat.generateStructured(prepared, schema));
  }

  /** Text chunks as the model writes them, under the same limits as `complete`. */
  async *stream(request: ChatRequest, options: LlmCallOptions = {}): AsyncGenerator<string> {
    const chat = await this.chat.current();
    const { prepared, settle, started, controller, timer, timeoutMs } = this.prepare(chat, request, options);
    let usage: TokenUsage = { inputTokens: estimateTokens(JSON.stringify(prepared)), outputTokens: 0 };
    let servedBy: ServedBy | undefined;
    try {
      for await (const chunk of chat.stream(prepared)) {
        if (typeof chunk === 'string') yield chunk;
        else ({ usage, servedBy } = chunk);
      }
    } catch (error) {
      throw this.translate(error, request.task, controller, timeoutMs);
    } finally {
      clearTimeout(timer);
      settle(usage, started, options, servedBy);
    }
  }

  async embedQuery(text: string, options: Pick<LlmCallOptions, 'knownNames'> = {}): Promise<QueryEmbedding> {
    const model = await this.embeddings.current();
    const { text: redacted } = redactPii(text, options);
    const vector = await this.withTimeout(model, (signal) => model.embedQuery(redacted, signal));
    return { vector, space: model.space, ...(model.minScore !== undefined && { minScore: model.minScore }) };
  }

  /**
   * Institutional documents: not redacted (their contact details are what students need). With
   * the model in use, or with `model` (documents being re-indexed for another one).
   */
  async embedDocuments(texts: string[], model?: EmbeddingModel): Promise<{ vectors: number[][]; space: EmbeddingSpace }> {
    const used = model ?? (await this.embeddings.current());
    return { vectors: await this.withTimeout(used, (signal) => used.embedDocuments(texts, signal)), space: used.space };
  }

  /** The embedding model in use, to embed several batches with the same one. */
  currentEmbeddings(): Promise<EmbeddingModel> {
    return this.embeddings.current();
  }

  private async call<T>(
    request: ChatRequest,
    options: LlmCallOptions,
    run: (prepared: ProviderChatRequest, chat: ChatModel) => Promise<{ value: T; usage: TokenUsage; servedBy?: ServedBy }>,
  ): Promise<T> {
    const chat = await this.chat.current();
    const { prepared, settle, started, controller, timer, timeoutMs } = this.prepare(chat, request, options);
    let usage: TokenUsage | undefined;
    let servedBy: ServedBy | undefined;
    try {
      const result = await run(prepared, chat);
      ({ usage, servedBy } = result);
      return result.value;
    } catch (error) {
      throw this.translate(error, request.task, controller, timeoutMs);
    } finally {
      clearTimeout(timer);
      settle(usage ?? { inputTokens: estimateTokens(JSON.stringify(prepared)), outputTokens: 0 }, started, options, servedBy);
    }
  }

  private prepare(chat: ChatModel, request: ChatRequest, options: LlmCallOptions) {
    const prepared = this.fit({
      ...request,
      input: redactPii(request.input, options).text,
      ...(request.history && {
        history: request.history.map((turn) => ({ ...turn, content: redactPii(turn.content, options).text })),
      }),
      maxOutputTokens: this.settings.maxOutputTokens,
      signal: undefined as unknown as AbortSignal,
    });
    const reserve = estimateTokens(promptText(prepared)) + prepared.maxOutputTokens;
    const release = options.budget?.reserve(request.task, reserve);
    const controller = new AbortController();
    const timeoutMs = chat.timeoutMs ?? this.settings.timeoutMs;
    const timer = setTimeout(() => controller.abort(new LlmTimeoutError(request.task, timeoutMs)), timeoutMs);
    prepared.signal = controller.signal;
    const started = Date.now();
    const settle = (usage: TokenUsage, since: number, opts: LlmCallOptions, servedBy?: ServedBy) => {
      release?.(usage.inputTokens + usage.outputTokens);
      opts.records?.push({
        task: request.task,
        provider: servedBy?.provider ?? chat.provider,
        model: servedBy?.model ?? chat.modelName,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs: Date.now() - since,
        ...(servedBy?.fallback && { fallback: true as const }),
      });
    };
    return { prepared, settle, started, controller, timer, timeoutMs };
  }

  /** Keeps the estimated input under LLM_MAX_INPUT_TOKENS: drops old turns, then trims context, then input. */
  private fit(request: ProviderChatRequest): ProviderChatRequest {
    const limit = this.settings.maxInputTokens;
    const fitted = { ...request, history: [...(request.history ?? [])] };
    while (estimateTokens(promptText(fitted)) > limit && fitted.history.length) fitted.history.shift();
    const over = () => estimateTokens(promptText(fitted)) - limit;
    if (over() > 0 && fitted.context) {
      fitted.context = fitted.context.slice(0, Math.max(0, fitted.context.length - over() * 4));
    }
    if (over() > 0) fitted.input = fitted.input.slice(0, Math.max(0, fitted.input.length - over() * 4));
    return fitted;
  }

  private translate(error: unknown, task: LlmTask, controller: AbortController, timeoutMs: number): unknown {
    if (controller.signal.aborted && controller.signal.reason instanceof LlmTimeoutError) {
      this.logger.warn(`Model call timed out (${task})`);
      return controller.signal.reason;
    }
    if (error instanceof ProviderError && error.kind === 'timeout') return new LlmTimeoutError(task, timeoutMs);
    return error;
  }

  private async withTimeout<T>(model: EmbeddingModel, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timeoutMs = model.timeoutMs ?? this.settings.timeoutMs;
    const timer = setTimeout(() => controller.abort(new LlmTimeoutError('embed', timeoutMs)), timeoutMs);
    try {
      return await work(controller.signal);
    } catch (error) {
      if (controller.signal.aborted || (error instanceof ProviderError && error.kind === 'timeout')) throw new LlmTimeoutError('embed', timeoutMs);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

function promptText(request: ChatRequest): string {
  return [request.system, request.context ?? '', request.input, ...(request.history ?? []).map((turn) => turn.content)].join('\n');
}
