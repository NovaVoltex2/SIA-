import { Inject, Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import { LLM_SETTINGS } from './llm.tokens.js';
import type { LlmSettings } from './llm.config.js';
import {
  ChatModel,
  EmbeddingModel,
  LlmTimeoutError,
  type ChatRequest,
  type LlmCallRecord,
  type LlmTask,
  type ProviderChatRequest,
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

/**
 * The one way to the models. Every chat call: redacts personal data from the student's text,
 * trims the input to LLM_MAX_INPUT_TOKENS, caps the output at LLM_MAX_OUTPUT_TOKENS, aborts
 * after LLM_TIMEOUT_MS (OLLAMA_TIMEOUT_MS for a local model), charges the turn's token budget and records provider, model and usage.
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

  /** The longest one chat call can take with the model in use now. */
  async chatTimeoutMs(): Promise<number> {
    return (await this.chat.current()).timeoutMs ?? this.settings.timeoutMs;
  }

  async complete(request: ChatRequest, options: LlmCallOptions = {}): Promise<string> {
    return this.call(request, options, async (prepared, chat) => {
      const result = await chat.generate(prepared);
      return { value: result.text, usage: result.usage };
    });
  }

  async structured<T extends Record<string, unknown>>(
    request: ChatRequest,
    schema: z.ZodType<T>,
    options: LlmCallOptions = {},
  ): Promise<T> {
    return this.call(request, options, async (prepared, chat) => {
      const result = await chat.generateStructured(prepared, schema);
      return { value: result.value, usage: result.usage };
    });
  }

  /** Text chunks as the model writes them, under the same limits as `complete`. */
  async *stream(request: ChatRequest, options: LlmCallOptions = {}): AsyncGenerator<string> {
    const chat = await this.chat.current();
    const { prepared, settle, started, controller, timer } = this.prepare(chat, request, options);
    let usage: TokenUsage = { inputTokens: estimateTokens(JSON.stringify(prepared)), outputTokens: 0 };
    try {
      for await (const chunk of chat.stream(prepared)) {
        if (typeof chunk === 'string') yield chunk;
        else usage = chunk.usage;
      }
    } catch (error) {
      throw this.translate(error, request.task, controller);
    } finally {
      clearTimeout(timer);
      settle(usage, started, options);
    }
  }

  async embedQuery(text: string, options: Pick<LlmCallOptions, 'knownNames'> = {}): Promise<number[]> {
    const { text: redacted } = redactPii(text, options);
    return this.withTimeout('embed', (signal) => this.embeddings.embedQuery(redacted, signal));
  }

  /** Institutional documents: not redacted (their contact details are what students need). */
  async embedDocuments(texts: string[]): Promise<number[][]> {
    return this.withTimeout('embed', (signal) => this.embeddings.embedDocuments(texts, signal));
  }

  private async call<T>(
    request: ChatRequest,
    options: LlmCallOptions,
    run: (prepared: ProviderChatRequest, chat: ChatModel) => Promise<{ value: T; usage: TokenUsage }>,
  ): Promise<T> {
    const chat = await this.chat.current();
    const { prepared, settle, started, controller, timer } = this.prepare(chat, request, options);
    let usage: TokenUsage | undefined;
    try {
      const result = await run(prepared, chat);
      usage = result.usage;
      return result.value;
    } catch (error) {
      throw this.translate(error, request.task, controller);
    } finally {
      clearTimeout(timer);
      settle(usage ?? { inputTokens: estimateTokens(JSON.stringify(prepared)), outputTokens: 0 }, started, options);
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
    const settle = (usage: TokenUsage, since: number, opts: LlmCallOptions) => {
      release?.(usage.inputTokens + usage.outputTokens);
      opts.records?.push({
        task: request.task,
        provider: chat.provider,
        model: chat.modelName,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        latencyMs: Date.now() - since,
      });
    };
    return { prepared, settle, started, controller, timer };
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

  private translate(error: unknown, task: LlmTask, controller: AbortController): unknown {
    if (controller.signal.aborted && controller.signal.reason instanceof LlmTimeoutError) {
      this.logger.warn(`Model call timed out (${task})`);
      return controller.signal.reason;
    }
    return error;
  }

  private async withTimeout<T>(task: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timeoutMs = this.embeddings.timeoutMs ?? this.settings.timeoutMs;
    const timer = setTimeout(() => controller.abort(new LlmTimeoutError(task, timeoutMs)), timeoutMs);
    try {
      return await work(controller.signal);
    } catch (error) {
      if (controller.signal.aborted && controller.signal.reason instanceof LlmTimeoutError) throw controller.signal.reason;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

function promptText(request: ChatRequest): string {
  return [request.system, request.context ?? '', request.input, ...(request.history ?? []).map((turn) => turn.content)].join('\n');
}
