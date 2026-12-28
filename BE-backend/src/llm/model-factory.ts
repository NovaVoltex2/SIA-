import { FakeChatModel } from './fake-chat.model.js';
import { FakeEmbeddingModel } from './fake-embedding.model.js';
import { GeminiChatModel, GeminiEmbeddingModel } from './gemini.models.js';
import type { LlmModelSettings } from './llm.config.js';
import type { ChatModel, EmbeddingModel, LlmProvider } from './llm.types.js';
import { OllamaChatModel, OllamaEmbeddingModel } from './ollama.models.js';

/** The chat model of a provider (default: the configured one). */
export function createChatModel(settings: LlmModelSettings, provider: LlmProvider = settings.provider): ChatModel {
  const model = settings.chatModels[provider];
  if (provider === 'gemini') return new GeminiChatModel(model, settings.apiKey!);
  if (provider === 'ollama') return new OllamaChatModel(model, settings.ollama);
  return new FakeChatModel(model);
}

/** The embedding model. One per deployment: vectors of different models can't be compared. */
export function createEmbeddingModel(settings: LlmModelSettings): EmbeddingModel {
  const { embeddingProvider, embeddingModel, dimensions } = settings;
  if (embeddingProvider === 'gemini') return new GeminiEmbeddingModel(embeddingModel, dimensions, settings.apiKey!);
  if (embeddingProvider === 'ollama') return new OllamaEmbeddingModel(embeddingModel, dimensions, settings.ollama);
  return new FakeEmbeddingModel(dimensions, embeddingModel);
}
