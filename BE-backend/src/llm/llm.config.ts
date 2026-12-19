import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type { LlmProvider } from './llm.types.js';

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

/** Default relevance thresholds per embedding provider (the fake's scores run lower). */
export const DEFAULT_RAG_MIN_SCORE: Record<LlmProvider, number> = { gemini: 0.7, fake: 0.6 };

type LlmEnv = Pick<
  Env,
  | 'NODE_ENV'
  | 'LLM_PROVIDER'
  | 'GEMINI_API_KEY'
  | 'GEMINI_CHAT_MODEL'
  | 'GEMINI_EMBEDDING_MODEL'
  | 'EMBEDDING_DIMENSIONS'
  | 'LLM_TIMEOUT_MS'
  | 'LLM_MAX_OUTPUT_TOKENS'
  | 'LLM_MAX_INPUT_TOKENS'
  | 'LLM_TURN_TOKEN_BUDGET'
  | 'RAG_MIN_SCORE'
>;

/**
 * The model settings from validated config. `LLM_PROVIDER` defaults to `fake` outside
 * production; production must use Gemini with a key, so a missing secret stops the app at boot
 * instead of serving canned answers.
 */
export function resolveLlmSettings(env: LlmEnv): LlmSettings {
  const production = env.NODE_ENV === 'production';
  const provider = env.LLM_PROVIDER ?? (production ? 'gemini' : 'fake');
  if (production && provider !== 'gemini') {
    throw new Error('LLM_PROVIDER must be gemini in production (the fake model is for development and tests)');
  }
  if (provider === 'gemini' && !env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER is gemini');
  }
  return {
    provider,
    ...(provider === 'gemini' && { apiKey: env.GEMINI_API_KEY }),
    chatModel: provider === 'gemini' ? env.GEMINI_CHAT_MODEL : 'sia-fake-chat-1',
    embeddingModel: provider === 'gemini' ? env.GEMINI_EMBEDDING_MODEL : 'sia-fake-embedding-1',
    dimensions: env.EMBEDDING_DIMENSIONS,
    timeoutMs: env.LLM_TIMEOUT_MS,
    maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    maxInputTokens: env.LLM_MAX_INPUT_TOKENS,
    turnTokenBudget: env.LLM_TURN_TOKEN_BUDGET,
    ragMinScore: env.RAG_MIN_SCORE ?? DEFAULT_RAG_MIN_SCORE[provider],
  };
}

export function llmSettingsFrom(config: ConfigService<Env, true>): LlmSettings {
  const get = <K extends keyof LlmEnv>(key: K) => config.get(key, { infer: true }) as LlmEnv[K];
  return resolveLlmSettings({
    NODE_ENV: get('NODE_ENV'),
    LLM_PROVIDER: get('LLM_PROVIDER'),
    GEMINI_API_KEY: get('GEMINI_API_KEY'),
    GEMINI_CHAT_MODEL: get('GEMINI_CHAT_MODEL'),
    GEMINI_EMBEDDING_MODEL: get('GEMINI_EMBEDDING_MODEL'),
    EMBEDDING_DIMENSIONS: get('EMBEDDING_DIMENSIONS'),
    LLM_TIMEOUT_MS: get('LLM_TIMEOUT_MS'),
    LLM_MAX_OUTPUT_TOKENS: get('LLM_MAX_OUTPUT_TOKENS'),
    LLM_MAX_INPUT_TOKENS: get('LLM_MAX_INPUT_TOKENS'),
    LLM_TURN_TOKEN_BUDGET: get('LLM_TURN_TOKEN_BUDGET'),
    RAG_MIN_SCORE: get('RAG_MIN_SCORE'),
  });
}
