import { FakeChatModel } from '../../llm/fake-chat.model.js';
import { FakeEmbeddingModel } from '../../llm/fake-embedding.model.js';
import { overlap } from '../../llm/text.js';
import type { ProviderAdapter } from '../ai.types.js';

/** The deterministic, offline models of development and tests. Never allowed in production. */
export const fakeAdapter: ProviderAdapter = {
  key: 'none',
  customBaseUrl: false,
  local: true,
  assumedFeatures: { streaming: true, structuredOutput: 'json_schema' },
  clients: {
    chat: (_, spec) => new FakeChatModel(spec.name),
    embedding: (_, spec, { dimensions }) => new FakeEmbeddingModel(dimensions, spec.name),
    rerank: () => ({
      async rerank(query, documents, limit, signal) {
        signal.throwIfAborted();
        const results = documents
          .map((text, index) => ({ index, score: overlap(query, text) }))
          .sort((a, b) => b.score - a.score || a.index - b.index);
        return { results: results.slice(0, limit) };
      },
    }),
  },
  check: async (config) => config.models.map((model) => model.name),
};
