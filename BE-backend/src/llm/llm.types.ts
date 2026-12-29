import type { z } from 'zod';
import { embeddingSpace, type EmbeddingSpace, type ModelParameters } from '../ai/ai.types.js';

/**
 * SIA Intelligence's model layer: chat and embedding models behind two small abstract classes,
 * so the agent and the knowledge base never depend on a vendor. Which provider and model answers
 * is decided by the AI layer (src/ai): the environment's defaults, or a super admin's choice.
 */

/** A provider's name, e.g. `gemini`: a preset (src/ai/provider-presets.ts) or one an admin registered. */
export type LlmProvider = string;

/**
 * What a call is for. Providers may use it (the fake answers by task); it is also recorded
 * with every assistant message.
 */
export const LLM_TASKS = ['safety', 'classify', 'rewrite', 'answer', 'summary'] as const;
export type LlmTask = (typeof LLM_TASKS)[number];

export interface ChatTurn {
  role: 'student' | 'assistant';
  content: string;
}

/**
 * One model call. `system` and `context` are trusted text written or vetted by SIA (guardrails,
 * category lists, retrieved knowledge) and are sent as they are. `input` and `history` come from
 * the student: LlmService redacts personal data from them before any provider sees them.
 */
export interface ChatRequest {
  task: LlmTask;
  system: string;
  context?: string;
  input: string;
  history?: ChatTurn[];
}

/** What reaches a provider: the request after redaction and trimming, plus call limits. */
export interface ProviderChatRequest extends ChatRequest {
  maxOutputTokens: number;
  signal: AbortSignal;
  /** The route's settings (temperature, effort). */
  parameters?: ModelParameters;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Which model answered, when it may not be the one asked (a fallback). */
export interface ServedBy {
  provider: LlmProvider;
  model: string;
  fallback: boolean;
}

export interface ChatResult {
  text: string;
  usage: TokenUsage;
  servedBy?: ServedBy;
}

export interface StructuredResult<T> {
  value: T;
  usage: TokenUsage;
  servedBy?: ServedBy;
}

/** A chat model. Each adapter of src/ai/adapters builds one; RoutedChatModel stands for the one in use. */
export abstract class ChatModel {
  abstract readonly provider: LlmProvider;
  abstract readonly modelName: string;
  /** The provider's own limit per call; unset, LLM_TIMEOUT_MS applies. */
  readonly timeoutMs?: number;
  /** The model to use for one call: itself, unless it stands for one that can be switched. */
  async current(): Promise<ChatModel> {
    return this;
  }
  abstract generate(request: ProviderChatRequest): Promise<ChatResult>;
  /** A value matching `schema`, always validated. */
  abstract generateStructured<T extends Record<string, unknown>>(
    request: ProviderChatRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredResult<T>>;
  /** Text as it is produced; the usage comes last. */
  abstract stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage; servedBy?: ServedBy }>;
}

/** An embedding model producing vectors of `dimensions` numbers. */
export abstract class EmbeddingModel {
  abstract readonly provider: LlmProvider;
  abstract readonly modelName: string;
  abstract readonly dimensions: number;
  /** How texts are prepared. Change it with the preparation: old vectors then stop being comparable. */
  readonly version: string = '1';
  /** The provider's own limit per call; unset, LLM_TIMEOUT_MS applies. */
  readonly timeoutMs?: number;
  /** Relevance threshold for this model's scores; unset, the deployment's (RAG_MIN_SCORE). */
  readonly minScore?: number;
  /** Which vectors this model's can be compared with. */
  get space(): EmbeddingSpace {
    return embeddingSpace(this);
  }
  /** The model to use for one piece of work: itself, unless it stands for one that can be switched. */
  async current(): Promise<EmbeddingModel> {
    return this;
  }
  /** Knowledge chunks (retrieval documents). `report` gets the usage, when the provider tells. */
  abstract embedDocuments(texts: string[], signal: AbortSignal, report?: UsageReport): Promise<number[][]>;
  /** A student's question (retrieval query). */
  abstract embedQuery(text: string, signal: AbortSignal, report?: UsageReport): Promise<number[]>;
}

export type UsageReport = (usage: TokenUsage) => void;

/** One model call, as recorded with the assistant message that used it (plan §5.2). */
export interface LlmCallRecord {
  task: LlmTask;
  provider: LlmProvider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  /** The model in use failed and a configured fallback answered. */
  fallback?: true;
}

export class LlmTimeoutError extends Error {
  constructor(task: string, ms: number) {
    super(`The ${task} model call took longer than ${ms} ms`);
    this.name = 'LlmTimeoutError';
  }
}

export class LlmBudgetExceededError extends Error {
  constructor(task: string) {
    super(`The token budget for this turn is spent (before the ${task} call)`);
    this.name = 'LlmBudgetExceededError';
  }
}
