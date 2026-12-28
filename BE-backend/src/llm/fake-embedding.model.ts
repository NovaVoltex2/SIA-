import { EmbeddingModel } from './llm.types.js';
import { tokenize } from './text.js';

/**
 * Deterministic embeddings for development and tests: hashed bag of words (accent-free,
 * stopwords removed, lightly stemmed) plus word bigrams, L2-normalised. Texts sharing words land
 * near each other under cosine similarity, so Atlas Vector Search behaves sensibly offline.
 */
export class FakeEmbeddingModel extends EmbeddingModel {
  readonly provider = 'fake' as const;

  constructor(
    readonly dimensions: number,
    readonly modelName = 'sia-fake-embedding-1',
  ) {
    super();
  }

  async embedDocuments(texts: string[], signal: AbortSignal): Promise<number[][]> {
    signal.throwIfAborted();
    return texts.map((text) => this.vector(text));
  }

  async embedQuery(text: string, signal: AbortSignal): Promise<number[]> {
    signal.throwIfAborted();
    return this.vector(text);
  }

  private vector(text: string): number[] {
    const vector = Array.from({ length: this.dimensions }, () => 0);
    const words = tokenize(text);
    const add = (feature: string, weight: number) => {
      const hash = fnv1a(feature);
      vector[hash % this.dimensions] += hash & 0x80000000 ? -weight : weight;
    };
    for (const word of words) add(word, 1);
    for (let i = 1; i < words.length; i++) add(`${words[i - 1]} ${words[i]}`, 0.5);
    const norm = Math.hypot(...vector);
    // Cosine similarity needs a non-zero vector: an empty text points along one fixed axis.
    if (norm === 0) {
      vector[0] = 1;
      return vector;
    }
    return vector.map((value) => value / norm);
  }
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
