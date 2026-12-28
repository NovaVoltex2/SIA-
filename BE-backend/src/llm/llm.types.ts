import type { z } from 'zod';

/**
 * SIA Intelligence's model layer: chat and embedding models behind two small abstract classes,
 * so the agent and the knowledge base never depend on a vendor SDK. `LLM_PROVIDER` picks
 * Gemini (production), a local model through Ollama, or the deterministic fake (development,
 * tests, CI: no key, no network). A super admin can switch the chat model while the app runs
 * (model-switch.service.ts).
 */

export const LLM_PROVIDERS = ['gemini', 'ollama', 'fake'] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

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
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ChatResult {
  text: string;
  usage: TokenUsage;
}

export interface StructuredResult<T> {
  value: T;
  usage: TokenUsage;
}

/** A chat model. Implementations: GeminiChatModel, OllamaChatModel, FakeChatModel. */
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
  /** A value matching `schema` (Gemini structured output; the fake builds one by rules). */
  abstract generateStructured<T extends Record<string, unknown>>(
    request: ProviderChatRequest,
    schema: z.ZodType<T>,
  ): Promise<StructuredResult<T>>;
  /** Text as it is produced; the usage comes last. */
  abstract stream(request: ProviderChatRequest): AsyncIterable<string | { usage: TokenUsage }>;
}

/** An embedding model producing vectors of `dimensions` numbers. */
export abstract class EmbeddingModel {
  abstract readonly provider: LlmProvider;
  abstract readonly modelName: string;
  abstract readonly dimensions: number;
  /** The provider's own limit per call; unset, LLM_TIMEOUT_MS applies. */
  readonly timeoutMs?: number;
  /** Knowledge chunks (retrieval documents). */
  abstract embedDocuments(texts: string[], signal: AbortSignal): Promise<number[][]>;
  /** A student's question (retrieval query). */
  abstract embedQuery(text: string, signal: AbortSignal): Promise<number[]>;
}

/** One model call, as recorded with the assistant message that used it (plan §5.2). */
export interface LlmCallRecord {
  task: LlmTask;
  provider: LlmProvider;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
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
