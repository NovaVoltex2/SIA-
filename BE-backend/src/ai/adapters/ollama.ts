import { OllamaChatModel, OllamaEmbeddingModel, type OllamaOptions } from '../../llm/ollama.models.js';
import type { ProviderAdapter, ProviderConfig } from '../ai.types.js';
import { providerJson } from '../http.js';
import { ProviderError } from '../provider-error.js';

function optionsOf(config: ProviderConfig): OllamaOptions {
  const { keepAlive = '10m', contextTokens = 8192 } = config.options as Partial<OllamaOptions>;
  return { baseUrl: config.baseUrl!, keepAlive, contextTokens, timeoutMs: config.timeoutMs ?? 120_000, provider: config.name };
}

export const ollamaAdapter: ProviderAdapter = {
  key: 'none',
  customBaseUrl: true,
  local: true,
  assumedFeatures: { streaming: true, structuredOutput: 'json_schema' },
  clients: {
    chat: (config, spec) => new OllamaChatModel(spec.name, optionsOf(config)),
    embedding: (config, spec, { dimensions }) => new OllamaEmbeddingModel(spec.name, dimensions, optionsOf(config)),
  },
  async check(config, signal) {
    try {
      const { models = [] } = await providerJson<{ models?: { name: string }[] }>(config, '/api/tags', { method: 'GET', signal });
      return models.flatMap(({ name }) => (name.endsWith(':latest') ? [name, name.slice(0, -':latest'.length)] : [name]));
    } catch (error) {
      if (!(error instanceof ProviderError) || error.kind !== 'unavailable' || error.status) throw error;
      throw new ProviderError('unavailable', config.name, { message: 'Ollama is not reachable: is "ollama serve" running?' });
    }
  },
};
