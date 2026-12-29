import { GeminiChatModel, GeminiEmbeddingModel } from '../../llm/gemini.models.js';
import type { ProviderAdapter } from '../ai.types.js';
import { providerJson } from '../http.js';

export const geminiAdapter: ProviderAdapter = {
  key: 'required',
  customBaseUrl: false,
  assumedFeatures: { streaming: true, structuredOutput: 'json_schema' },
  clients: {
    chat: (config, spec) => new GeminiChatModel(spec.name, config.apiKey!),
    embedding: (config, spec, { dimensions }) => new GeminiEmbeddingModel(spec.name, dimensions, config.apiKey!),
  },
  async check(config, signal) {
    const { models } = await providerJson<{ models?: { name: string }[] }>(config, '/v1beta/models?pageSize=1000', {
      method: 'GET',
      headers: { 'x-goog-api-key': config.apiKey ?? '' },
      signal,
    });
    return models?.map(({ name }) => name.replace(/^models\//, '')) ?? null;
  },
};
