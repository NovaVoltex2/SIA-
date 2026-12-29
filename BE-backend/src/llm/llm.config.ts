import type { ConfigService } from '@nestjs/config';
import type { ModelSpec, ProviderConfig, RouteTarget } from '../ai/ai.types.js';
import { PRESET_NAMES, PROVIDER_PRESETS, type PresetName, type ProviderPreset } from '../ai/provider-presets.js';
import type { Env } from '../config/env.schema.js';
import type { LlmProvider } from './llm.types.js';

export interface LlmSettings {
  provider: LlmProvider;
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

/** The settings plus what the AI layer (src/ai) starts from. */
export interface LlmModelSettings extends LlmSettings {
  production: boolean;
  embeddingProvider: LlmProvider;
  /** The presets with their address and key from the environment. Holds keys: never return it. */
  providers: ProviderConfig[];
  /** Providers this deployment may use (AI_ALLOWED_PROVIDERS). Null: any. */
  allowedProviders: string[] | null;
  /** What answers until an admin chooses otherwise. */
  defaults: { chat: RouteTarget; embedding: RouteTarget };
}

/**
 * Default relevance thresholds: the fake's scores run lower. Ollama's was checked with
 * qwen3-embedding:0.6b on a dozen synthetic questions (answerable ones scored 0.71 and up,
 * others under 0.70): too close to trust before tuning on real documents. Scores of other models
 * are not comparable, so tune with `pnpm run eval:rag` before using one.
 */
export const DEFAULT_RAG_MIN_SCORE = 0.7;
export const FAKE_RAG_MIN_SCORE = 0.6;

/** Calls one app instance makes to a provider at the same time, unless an admin says otherwise. */
const DEFAULT_CONCURRENCY = 8;

/** The variables this file reads, also for the evaluation commands to parse without the rest. */
export const LLM_ENV_KEYS = {
  NODE_ENV: true,
  LLM_PROVIDER: true,
  LLM_MODEL: true,
  EMBEDDING_PROVIDER: true,
  EMBEDDING_MODEL: true,
  AI_ALLOWED_PROVIDERS: true,
  GEMINI_API_KEY: true,
  OPENAI_API_KEY: true,
  ANTHROPIC_API_KEY: true,
  GROQ_API_KEY: true,
  MISTRAL_API_KEY: true,
  DEEPSEEK_API_KEY: true,
  OPENROUTER_API_KEY: true,
  COHERE_API_KEY: true,
  TAVILY_API_KEY: true,
  CUSTOM_AI_BASE_URL: true,
  CUSTOM_AI_API_KEY: true,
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
} as const satisfies Partial<Record<keyof Env, true>>;

type LlmEnv = Pick<Env, keyof typeof LLM_ENV_KEYS>;

/**
 * The model settings from validated config. `LLM_PROVIDER` defaults to `fake` outside
 * production. Production only uses the providers of AI_ALLOWED_PROVIDERS (default: Gemini), with
 * their key, so a missing secret stops the app at boot instead of serving canned answers, and
 * student messages can't reach a provider nobody approved.
 */
export function resolveLlmSettings(env: LlmEnv): LlmModelSettings {
  const production = env.NODE_ENV === 'production';
  const allowedProviders = env.AI_ALLOWED_PROVIDERS ?? (production ? ['gemini'] : null);
  if (production && allowedProviders?.includes('fake')) {
    throw new Error("AI_ALLOWED_PROVIDERS can't include fake in production");
  }
  const provider = env.LLM_PROVIDER ?? (production ? 'gemini' : 'fake');
  const embeddingProvider = env.EMBEDDING_PROVIDER ?? provider;
  const providers = PRESET_NAMES.map((name) => presetConfig(name, env, production));

  const target = (variable: 'LLM' | 'EMBEDDING', name: PresetName, capability: 'chat' | 'embedding'): RouteTarget => {
    const config = providers.find((candidate) => candidate.name === name)!;
    if (allowedProviders && !allowedProviders.includes(name)) {
      throw new Error(`${variable}_PROVIDER ${name} is not in AI_ALLOWED_PROVIDERS${production ? ' (in production: only gemini unless set)' : ''}`);
    }
    const preset: ProviderPreset = PROVIDER_PRESETS[name];
    if (!config.baseUrl && name === 'custom') throw new Error(`CUSTOM_AI_BASE_URL is required when ${variable}_PROVIDER is custom`);
    // A server of one's own may need no key.
    if (preset.keyVariable && name !== 'custom' && !config.apiKey) {
      throw new Error(`${preset.keyVariable} is required when LLM_PROVIDER or EMBEDDING_PROVIDER is ${name}`);
    }
    const model = env[`${variable}_MODEL`] ?? defaultModel(config, capability);
    if (!model) throw new Error(`${variable}_MODEL is required when ${variable}_PROVIDER is ${name}`);
    const known = config.models.find((spec) => spec.name === model);
    if (!known) config.models.push({ name: model, capabilities: [capability], features: assumed(name, capability) });
    else if (!known.capabilities.includes(capability)) throw new Error(`${variable}_MODEL ${model} can't be used for ${capability}`);
    return { provider: name, model };
  };
  const chat = target('LLM', provider, 'chat');
  const embedding = target('EMBEDDING', embeddingProvider, 'embedding');
  embedding.parameters = { dimensions: env.EMBEDDING_DIMENSIONS };

  return {
    production,
    provider,
    embeddingProvider,
    providers,
    allowedProviders,
    defaults: { chat, embedding },
    chatModel: chat.model,
    embeddingModel: embedding.model,
    dimensions: env.EMBEDDING_DIMENSIONS,
    timeoutMs: env.LLM_TIMEOUT_MS,
    maxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    maxInputTokens: env.LLM_MAX_INPUT_TOKENS,
    turnTokenBudget: env.LLM_TURN_TOKEN_BUDGET,
    ragMinScore: env.RAG_MIN_SCORE ?? (embeddingProvider === 'fake' ? FAKE_RAG_MIN_SCORE : DEFAULT_RAG_MIN_SCORE),
  };
}

/** The model a provider uses for a capability when only the provider is named. */
export function defaultModel(config: ProviderConfig, capability: ModelSpec['capabilities'][number]): string | undefined {
  return config.models.find((spec) => spec.capabilities.includes(capability))?.name;
}

/** Features to assume for a preset's undescribed model. Embedding sizes stay unknown. */
export function assumed(name: string, capability: ModelSpec['capabilities'][number]): ModelSpec['features'] {
  if (capability !== 'chat') return {};
  const preset = (PROVIDER_PRESETS as Record<string, ProviderPreset>)[name];
  return preset?.features ?? { streaming: true, structuredOutput: 'prompt' };
}

function presetConfig(name: PresetName, env: LlmEnv, production: boolean): ProviderConfig {
  const preset: ProviderPreset = PROVIDER_PRESETS[name];
  const apiKey = preset.keyVariable && (env as Record<string, unknown>)[preset.keyVariable];
  const config: ProviderConfig = {
    name,
    label: preset.label,
    adapter: preset.adapter,
    builtIn: true,
    enabled: name !== 'fake' || !production,
    maxConcurrency: DEFAULT_CONCURRENCY,
    models: preset.models.map((spec) => ({ ...spec })),
    options: { ...preset.options },
    ...(preset.baseUrl && { baseUrl: preset.baseUrl }),
    ...(typeof apiKey === 'string' && { apiKey, keySource: 'environment' as const }),
  };
  const structured = { streaming: true, structuredOutput: 'json_schema' as const };
  if (name === 'gemini') {
    config.models.push(
      { name: env.GEMINI_CHAT_MODEL, capabilities: ['chat'], features: structured },
      { name: env.GEMINI_EMBEDDING_MODEL, capabilities: ['embedding'], features: {} },
    );
  } else if (name === 'ollama') {
    config.baseUrl = env.OLLAMA_BASE_URL;
    config.timeoutMs = env.OLLAMA_TIMEOUT_MS;
    config.options = { keepAlive: env.OLLAMA_KEEP_ALIVE, contextTokens: env.OLLAMA_CONTEXT_TOKENS };
    config.models.push(
      { name: env.OLLAMA_CHAT_MODEL, capabilities: ['chat'], features: { ...structured, contextTokens: env.OLLAMA_CONTEXT_TOKENS } },
      { name: env.OLLAMA_EMBEDDING_MODEL, capabilities: ['embedding'], features: {} },
    );
  } else if (name === 'fake') {
    config.models.push(
      { name: 'sia-fake-chat-1', capabilities: ['chat'], features: structured },
      { name: 'sia-fake-embedding-1', capabilities: ['embedding'], features: {} },
    );
  } else if (name === 'custom' && env.CUSTOM_AI_BASE_URL) {
    config.baseUrl = env.CUSTOM_AI_BASE_URL;
  }
  return config;
}

export function llmSettingsFrom(config: ConfigService<Env, true>): LlmModelSettings {
  const keys = Object.keys(LLM_ENV_KEYS) as (keyof LlmEnv)[];
  return resolveLlmSettings(Object.fromEntries(keys.map((key) => [key, config.get(key, { infer: true })])) as LlmEnv);
}
