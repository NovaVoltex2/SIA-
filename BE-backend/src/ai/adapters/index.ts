import type { ProviderAdapter } from '../ai.types.js';
import { anthropicAdapter } from './anthropic.js';
import { cohereAdapter } from './cohere.js';
import { fakeAdapter } from './fake.js';
import { geminiAdapter } from './gemini.js';
import { ollamaAdapter } from './ollama.js';
import { openAiCompatibleAdapter } from './openai-compatible.js';
import { tavilyAdapter } from './tavily.js';

/** Every API the app can speak. A new vendor API is one more entry here. */
export const ADAPTERS: Record<string, ProviderAdapter> = {
  gemini: geminiAdapter,
  openai_compatible: openAiCompatibleAdapter,
  anthropic: anthropicAdapter,
  ollama: ollamaAdapter,
  cohere: cohereAdapter,
  tavily: tavilyAdapter,
  fake: fakeAdapter,
};
