import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type PipelineStage } from 'mongoose';
import { LLM_SETTINGS } from '../llm/llm.tokens.js';
import type { LlmSettings } from '../llm/llm.config.js';
import { KnowledgeChunkEntity } from './knowledge.schema.js';
import { ALL_INSTITUTIONS, VECTOR_INDEX_NAME, type KnowledgeChunk, type KnowledgeLanguage } from './knowledge.types.js';

export type NewChunk = Omit<KnowledgeChunk, 'id'> & { embedding: number[]; ingestRun: string; tokenCount: number };

export interface VectorQuery {
  vector: number[];
  k: number;
  /** Chunks of this institution and of `all`; any institution when unset. */
  institution?: string;
  language?: KnowledgeLanguage;
  /** Published chunks only, unless false (admin previews). */
  publishedOnly?: boolean;
}

export interface ChunkHit extends KnowledgeChunk {
  /** Atlas vectorSearchScore: cosine similarity mapped to 0..1. */
  score: number;
}

type Row = KnowledgeChunkEntity & { _id: { toString(): string }; score?: number };

/**
 * The `knowledge_chunks` collection and its Atlas Vector Search index (`embedding`, cosine,
 * EMBEDDING_DIMENSIONS, filters `published`, `institution`, `language`), which is created or
 * updated at startup. Index builds and newly written chunks become searchable a moment later.
 */
@Injectable()
export class KnowledgeChunksRepository implements OnModuleInit {
  private readonly logger = new Logger(KnowledgeChunksRepository.name);

  constructor(
    @InjectModel(KnowledgeChunkEntity.name) private readonly chunks: Model<KnowledgeChunkEntity>,
    @Inject(LLM_SETTINGS) private readonly settings: LlmSettings,
  ) {}

  async onModuleInit() {
    await this.chunks.createIndexes();
    // Not awaited past creation: Atlas builds the index in the background.
    await this.ensureVectorIndex();
  }

  /** The index definition for the configured embedding size. */
  vectorIndexDefinition() {
    return {
      fields: [
        { type: 'vector', path: 'embedding', numDimensions: this.settings.dimensions, similarity: 'cosine' },
        { type: 'filter', path: 'published' },
        { type: 'filter', path: 'institution' },
        { type: 'filter', path: 'language' },
      ],
    };
  }

  /**
   * Creates the vector index, or updates it when its definition changed (e.g. new dimensions:
   * re-ingest every document afterwards). Never throws: without Atlas Search (a plain mongod)
   * retrieval finds nothing and the assistant says so, but the rest of the app runs.
   */
  async ensureVectorIndex(): Promise<void> {
    const collection = this.chunks.collection;
    const definition = this.vectorIndexDefinition();
    try {
      await this.chunks.createCollection().catch(() => undefined);
      const existing = (await collection.listSearchIndexes(VECTOR_INDEX_NAME).toArray())[0] as
        | { latestDefinition?: unknown }
        | undefined;
      if (!existing) {
        await collection.createSearchIndex({ name: VECTOR_INDEX_NAME, type: 'vectorSearch', definition });
        this.logger.log(`Creating vector search index ${VECTOR_INDEX_NAME} (${this.settings.dimensions} dimensions)`);
      } else if (JSON.stringify(existing.latestDefinition) !== JSON.stringify(definition)) {
        await collection.updateSearchIndex(VECTOR_INDEX_NAME, definition);
        this.logger.warn(`Updating vector search index ${VECTOR_INDEX_NAME}; re-ingest documents if the dimensions changed`);
      }
    } catch (error) {
      this.logger.error(`Vector search index not ready: ${(error as Error).message}`);
    }
  }

  /** Whether the index exists and answers queries (tests poll this after startup). */
  async vectorIndexQueryable(): Promise<boolean> {
    try {
      const [index] = (await this.chunks.collection.listSearchIndexes(VECTOR_INDEX_NAME).toArray()) as {
        queryable?: boolean;
      }[];
      return !!index?.queryable;
    } catch {
      return false;
    }
  }

  async insertMany(chunks: NewChunk[]): Promise<void> {
    if (chunks.length) await this.chunks.insertMany(chunks, { ordered: true });
  }

  /** Removes chunks of earlier runs once a new run's chunks are in. */
  async deleteOtherRuns(documentId: string, keepRun: string): Promise<void> {
    await this.chunks.deleteMany({ documentId, ingestRun: { $ne: keepRun } });
  }

  async deleteRun(documentId: string, run: string): Promise<void> {
    await this.chunks.deleteMany({ documentId, ingestRun: run });
  }

  async deleteForDocument(documentId: string): Promise<void> {
    await this.chunks.deleteMany({ documentId });
  }

  /** Keeps the copied fields in step with the document (publish, unpublish, metadata edits). */
  async syncDocumentFields(
    documentId: string,
    fields: Partial<Pick<KnowledgeChunk, 'published' | 'title' | 'institution' | 'language'>>,
  ): Promise<void> {
    if (Object.keys(fields).length) await this.chunks.updateMany({ documentId }, { $set: fields });
  }

  async countForDocument(documentId: string): Promise<number> {
    return this.chunks.countDocuments({ documentId });
  }

  /** Nearest chunks by cosine similarity, best first, with their scores. */
  async search(query: VectorQuery): Promise<ChunkHit[]> {
    const filter: Record<string, unknown> = {};
    if (query.publishedOnly !== false) filter.published = true;
    if (query.institution) filter.institution = { $in: [query.institution, ALL_INSTITUTIONS] };
    if (query.language) filter.language = query.language;
    const pipeline: PipelineStage[] = [
      {
        $vectorSearch: {
          index: VECTOR_INDEX_NAME,
          path: 'embedding',
          queryVector: query.vector,
          numCandidates: Math.max(50, query.k * 20),
          limit: query.k,
          ...(Object.keys(filter).length && { filter }),
        },
      } as PipelineStage,
      { $project: { embedding: 0 } },
      { $addFields: { score: { $meta: 'vectorSearchScore' } } },
    ];
    try {
      const rows = await this.chunks.aggregate<Row>(pipeline);
      return rows.map(toHit);
    } catch (error) {
      this.logger.error(`Vector search failed: ${(error as Error).message}`);
      return [];
    }
  }
}

function toHit(row: Row): ChunkHit {
  const hit: ChunkHit = {
    id: row._id.toString(),
    documentId: row.documentId,
    documentVersion: row.documentVersion,
    index: row.index,
    text: row.text,
    title: row.title,
    institution: row.institution,
    language: row.language,
    published: row.published,
    score: row.score ?? 0,
  };
  if (row.page !== undefined && row.page !== null) hit.page = row.page;
  if (row.pageEnd !== undefined && row.pageEnd !== null) hit.pageEnd = row.pageEnd;
  if (row.heading) hit.heading = row.heading;
  return hit;
}
