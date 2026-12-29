import type { Capability, ModelFeatures, ModelSpec } from './ai.types.js';

/**
 * The providers the app knows out of the box: address, adapter, quirks and a few models. A preset
 * does nothing until it has its key. Models are only listed where their names were checked against
 * the provider's documentation; others are registered by name (`LLM_MODEL`, or the admin API).
 * This file may be imported by the environment schema: keep it free of adapters.
 */
export interface ProviderPreset {
  label: string;
  adapter: string;
  /** Unset: comes from the environment (`ollama`, `custom`). */
  baseUrl?: string;
  /** Environment variable holding the key. */
  keyVariable?: string;
  models: ModelSpec[];
  /** Features of this provider's models when nobody described them. */
  features?: ModelFeatures;
  options?: Record<string, unknown>;
}

/** Room for thinking on top of the answer, at the low effort the app uses. */
const CLAUDE: ModelFeatures = {
  streaming: true,
  structuredOutput: 'json_schema',
  toolCalling: true,
  vision: true,
  contextTokens: 1_000_000,
  maxOutputTokens: 128_000,
  reasoningTokens: 4096,
};

const model = (name: string, capabilities: Capability[], features: ModelFeatures = {}): ModelSpec => ({ name, capabilities, features });

export const PROVIDER_PRESETS = {
  gemini: {
    label: 'Google Gemini',
    adapter: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    keyVariable: 'GEMINI_API_KEY',
    models: [],
  },
  ollama: { label: 'Ollama (own machine)', adapter: 'ollama', models: [] },
  fake: {
    label: 'Fake models (development and tests)',
    adapter: 'fake',
    models: [model('sia-fake-rerank-1', ['rerank'])],
  },
  openai: {
    label: 'OpenAI',
    adapter: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    keyVariable: 'OPENAI_API_KEY',
    models: [
      model('text-embedding-3-small', ['embedding'], { dimensions: [256, 512, 768, 1024, 1536] }),
      model('text-embedding-3-large', ['embedding'], { dimensions: [256, 512, 768, 1024, 1536, 3072] }),
      model('gpt-transcribe', ['speech_to_text']),
      model('gpt-4o-mini-tts', ['text_to_speech']),
    ],
    features: { streaming: true, structuredOutput: 'json_schema' },
    options: { tokenParameter: 'max_completion_tokens', streamUsage: true },
  },
  anthropic: {
    label: 'Anthropic Claude',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    keyVariable: 'ANTHROPIC_API_KEY',
    models: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'].map((name) =>
      model(name, ['chat', 'image_understanding'], CLAUDE),
    ),
  },
  groq: {
    label: 'Groq',
    adapter: 'openai_compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyVariable: 'GROQ_API_KEY',
    models: [],
    options: { temperature: 0.2 },
  },
  mistral: {
    label: 'Mistral',
    adapter: 'openai_compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    keyVariable: 'MISTRAL_API_KEY',
    models: [],
    options: { temperature: 0.2 },
  },
  deepseek: {
    label: 'DeepSeek',
    adapter: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    keyVariable: 'DEEPSEEK_API_KEY',
    models: [],
    // Accepts `json_object`, not `json_schema`.
    features: { streaming: true, structuredOutput: 'json_object' },
    options: { temperature: 0.2 },
  },
  openrouter: {
    label: 'OpenRouter',
    adapter: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyVariable: 'OPENROUTER_API_KEY',
    models: [],
    options: { temperature: 0.2 },
  },
  cohere: {
    label: 'Cohere',
    adapter: 'cohere',
    baseUrl: 'https://api.cohere.com',
    keyVariable: 'COHERE_API_KEY',
    models: [],
  },
  tavily: {
    label: 'Tavily (web search)',
    adapter: 'tavily',
    baseUrl: 'https://api.tavily.com',
    keyVariable: 'TAVILY_API_KEY',
    models: [model('basic', ['web_search']), model('advanced', ['web_search'])],
  },
  custom: {
    label: 'OpenAI-compatible server',
    adapter: 'openai_compatible',
    keyVariable: 'CUSTOM_AI_API_KEY',
    models: [],
    options: { temperature: 0.2 },
  },
} as const satisfies Record<string, ProviderPreset>;

export type PresetName = keyof typeof PROVIDER_PRESETS;
export const PRESET_NAMES = Object.keys(PROVIDER_PRESETS) as [PresetName, ...PresetName[]];
