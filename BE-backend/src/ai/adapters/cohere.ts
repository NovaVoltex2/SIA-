import { EmbeddingModel, type UsageReport } from '../../llm/llm.types.js';
import type { ModelSpec, ProviderAdapter, ProviderConfig, Reranker } from '../ai.types.js';
import { bearer, providerJson } from '../http.js';
import { ProviderError } from '../provider-error.js';
import { checkVectors } from './openai-compatible.js';

interface Meta {
  billed_units?: { input_tokens?: number };
}

function reranker(config: ProviderConfig, spec: ModelSpec): Reranker {
  return {
    async rerank(query, documents, limit, signal) {
      const reply = await providerJson<{ results?: { index: number; relevance_score: number }[]; meta?: Meta }>(config, '/v2/rerank', {
        headers: bearer(config),
        body: { model: spec.name, query, documents, top_n: limit },
        signal,
      });
      if (!reply.results?.every(({ index }) => index >= 0 && index < documents.length)) throw new ProviderError('bad_response', config.name);
      const tokens = reply.meta?.billed_units?.input_tokens;
      return {
        results: reply.results.map((result) => ({ index: result.index, score: result.relevance_score })),
        ...(tokens !== undefined && { usage: { inputTokens: tokens, outputTokens: 0 } }),
      };
    },
  };
}

/** Embeds documents and queries differently (`input_type`), as the model expects. */
class CohereEmbeddingModel extends EmbeddingModel {
  readonly provider: string;
  readonly modelName: string;

  constructor(
    private readonly config: ProviderConfig,
    private readonly spec: ModelSpec,
    readonly dimensions: number,
  ) {
    super();
    this.provider = config.name;
    this.modelName = spec.name;
  }

  async embedDocuments(texts: string[], signal: AbortSignal, report?: UsageReport): Promise<number[][]> {
    return texts.length ? this.embed(texts, 'search_document', signal, report) : [];
  }

  async embedQuery(text: string, signal: AbortSignal, report?: UsageReport): Promise<number[]> {
    return (await this.embed([text], 'search_query', signal, report))[0];
  }

  private async embed(texts: string[], inputType: string, signal: AbortSignal, report?: UsageReport) {
    const reply = await providerJson<{ embeddings?: { float?: number[][] }; meta?: Meta }>(this.config, '/v2/embed', {
      headers: bearer(this.config),
      body: {
        model: this.spec.name,
        texts,
        input_type: inputType,
        embedding_types: ['float'],
        ...(this.spec.features.dimensions?.length !== 1 && { output_dimension: this.dimensions }),
      },
      signal,
    });
    const tokens = reply.meta?.billed_units?.input_tokens;
    if (tokens !== undefined) report?.({ inputTokens: tokens, outputTokens: 0 });
    return checkVectors(this, reply.embeddings?.float ?? [], texts.length);
  }
}

export const cohereAdapter: ProviderAdapter = {
  key: 'required',
  customBaseUrl: false,
  assumedFeatures: {},
  clients: {
    rerank: reranker,
    embedding: (config, spec, { dimensions }) => new CohereEmbeddingModel(config, spec, dimensions),
  },
  async check(config, signal) {
    const { models } = await providerJson<{ models?: { name?: string }[] }>(config, '/v1/models?page_size=1000', {
      method: 'GET',
      headers: bearer(config),
      signal,
    });
    return models?.flatMap(({ name }) => (name ? [name] : [])) ?? null;
  },
};
