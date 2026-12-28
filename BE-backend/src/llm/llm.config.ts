import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type { LlmProvider } from './llm.types.js';
import type { OllamaOptions } from './ollama.models.js';

export interface LlmSettings {
  provider: LlmProvider;
  apiKey?: string;
  chatModel: string;
  embeddingModel: string;
  dimensions: number;
  timeoutMs: number;
  maxOutputTokens: number;
  maxInputTokens: number;
  turnTokenBudget: number;
  /** Retrieval relevance threshold (RAG_MIN_SCORE, or the provider's default). */
  ragMinScore: number;
}

/** The settings plus what building any allowed model needs (model-factory.ts). */
export interface LlmModelSettings extends LlmSettings {
  embeddingProvider: LlmProvider;
  /** Each provider's chat model name. */
  chatModels: Record<LlmProvider, string>;
  ollama: OllamaOptions;
  /** Providers this deployment may use for chat: the choices of `PUT /admin/ai-model`. */
  allowedProviders: LlmProvider[];
}

/**
 * Default relevance thresholds per embedding provider (the fake's scores run lower). Ollama's was
 * checked with qwen3-embedding:0.6b on a dozen synthetic questions (answerable ones scored 0.71
 * and up, others under 0.70): too close to trust before tuning on real documents.
 */
export const DEFAULT_RAG_MIN_SCORE: Record<LlmProvider, number> = { gemini: 0.7, ollama: 0.7, fake: 0.6 };

type LlmEnv = Pick<
  Env,
  | 'NODE_ENV'
  | 'LLM_PROVIDER'
  | 'EMBEDDING_PROVIDER'
  | 'GEMINI_API_KEY'
  | 'GEMINI_CHAT_MODEL'
  | 'GEMINI_EMBEDDING_MODEL'
  | 'OLLAMA_BASE_URL'
  | 'OLLAMA_CHAT_MODEL'
  | 'OLLAMA_EMBEDDING_MODEL'
  | 'OLLAMA_CONTEXT_TOKENS'
  | 'OLLAMA_TIMEOUT_MS'
  | 'OLLAMA_KEEP_ALIVE'
  | 'EMBEDDING_DIMENSIONS'
  | 'LLM_TIMEOUT_MS'
  | 'LLM_MAX_OUTPUT_TOKENS'
  | 'LLM_MAX_INPUT_TOKENS'
  | 'LLM_TURN_TOKEN_BUDGET'
  | 'RAG_MIN_SCORE'
>;

/**
 * The model settings from validated config. `LLM_PROVIDER` defaults to `fake` outside
 * production; production must use Gemini with a key, for chat and embeddings, so a missing
 * secret stops the app at boot instead of serving canned answers, and a local model can't reach
 * real students before it has passed the evaluations.
 */
export function resolveLlmSettings(env: LlmEnv): LlmModelSettings {
  const production = env.NODE_ENV === 'production';
  const provider = env.LLM_PROVIDER ?? (production ? 'gemini' : 'fake');
  const embeddingProvider = env.EMBEDDING_PROVIDER ?? provider;
  if (production && provider !== 'gemini') {
    throw new Error('LLM_PROVIDER must be gemini in production (local and fake models are for development and tests)');
  }
  if (production && embeddingProvider !== 'gemini') {
    throw new Error('EMBEDDING_PROVIDER must be gemini in production (local and fake models are for development and tests)');
  }
  if ((provider === 'gemini' || embeddingProvider === 'gemini') && !env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER or EMBEDDING_PROVIDER is gemini');
  }
  const chatModels = { gemini: env.GEMINI_CHAT_MODEL, ollama: env.OLLAMA_CHAT_MODEL, fake: 'sia-fake-chat-1' };
  const embeddingModels = {
    gemini: env.GEMINI_EMBEDDING_MODEL,
    ollama: env.OLLAMA_EMBEDDING_MODEL,
    fake: 'sia-fake-embedding-1',
  };
  return {
    provider,
    embeddingProvider,
    ...(env.GEMINI_API_KEY && { apiKey: env.GEMINI_API_KEY }),
    chatModel: chatModels[provider],
    chatModels,
    embeddingModel: embeddingModels[embeddingProvider],
    ollama: {
      baseUrl: env.OLLAMA_BASE_URL,
      keepAlive: env.OLLAMA_KEEP_ALIVE,
      contextTokens: env.OLLAMA_CONTEXT_TOKENS,
      timeoutMs: env.OLLAMA_TIMEOUT_MS,
    },
    allowedProviders: production ? ['gemini'] : [...(env.GEMINI_API_KEY ? ['gemini' as const] : []), 'ollama', 'fake'],
    dimensions: env.EMBEDDING_DIMENSIONS,
    timeoutMs: env.LLM_TIMEOUT_MS,
    maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    maxInputTokens: env.LLM_MAX_INPUT_TOKENS,
    turnTokenBudget: env.LLM_TURN_TOKEN_BUDGET,
    ragMinScore: env.RAG_MIN_SCORE ?? DEFAULT_RAG_MIN_SCORE[embeddingProvider],
  };
}

/** The variables above, for the evaluation commands to parse without the rest of the app's. */
export const LLM_ENV_KEYS = {
  NODE_ENV: true,
  LLM_PROVIDER: true,
  EMBEDDING_PROVIDER: true,
  GEMINI_API_KEY: true,
  GEMINI_CHAT_MODEL: true,
  GEMINI_EMBEDDING_MODEL: true,
  OLLAMA_BASE_URL: true,
  OLLAMA_CHAT_MODEL: true,
  OLLAMA_EMBEDDING_MODEL: true,
  OLLAMA_CONTEXT_TOKENS: true,
  OLLAMA_TIMEOUT_MS: true,
  OLLAMA_KEEP_ALIVE: true,
  EMBEDDING_DIMENSIONS: true,
  LLM_TIMEOUT_MS: true,
  LLM_MAX_OUTPUT_TOKENS: true,
  LLM_MAX_INPUT_TOKENS: true,
  LLM_TURN_TOKEN_BUDGET: true,
  RAG_MIN_SCORE: true,
} as const satisfies Record<keyof LlmEnv, true>;

export function llmSettingsFrom(config: ConfigService<Env, true>): LlmModelSettings {
  const get = <K extends keyof LlmEnv>(key: K) => config.get(key, { infer: true }) as LlmEnv[K];
  return resolveLlmSettings({
    NODE_ENV: get('NODE_ENV'),
    LLM_PROVIDER: get('LLM_PROVIDER'),
    EMBEDDING_PROVIDER: get('EMBEDDING_PROVIDER'),
    GEMINI_API_KEY: get('GEMINI_API_KEY'),
    GEMINI_CHAT_MODEL: get('GEMINI_CHAT_MODEL'),
    GEMINI_EMBEDDING_MODEL: get('GEMINI_EMBEDDING_MODEL'),
    OLLAMA_BASE_URL: get('OLLAMA_BASE_URL'),
    OLLAMA_CHAT_MODEL: get('OLLAMA_CHAT_MODEL'),
    OLLAMA_EMBEDDING_MODEL: get('OLLAMA_EMBEDDING_MODEL'),
    OLLAMA_CONTEXT_TOKENS: get('OLLAMA_CONTEXT_TOKENS'),
    OLLAMA_TIMEOUT_MS: get('OLLAMA_TIMEOUT_MS'),
    OLLAMA_KEEP_ALIVE: get('OLLAMA_KEEP_ALIVE'),
    EMBEDDING_DIMENSIONS: get('EMBEDDING_DIMENSIONS'),
    LLM_TIMEOUT_MS: get('LLM_TIMEOUT_MS'),
    LLM_MAX_OUTPUT_TOKENS: get('LLM_MAX_OUTPUT_TOKENS'),
    LLM_MAX_INPUT_TOKENS: get('LLM_MAX_INPUT_TOKENS'),
    LLM_TURN_TOKEN_BUDGET: get('LLM_TURN_TOKEN_BUDGET'),
    RAG_MIN_SCORE: get('RAG_MIN_SCORE'),
  });
}
