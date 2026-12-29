import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type PipelineStage } from 'mongoose';
import type { EmbeddingSpace } from '../ai/ai.types.js';
import { KnowledgeChunkEntity } from './knowledge.schema.js';
import { ALL_INSTITUTIONS, vectorIndexName, type KnowledgeChunk, type KnowledgeLanguage } from './knowledge.types.js';

export type NewChunk = Omit<KnowledgeChunk, 'id'> & { embedding: number[]; ingestRun: string; tokenCount: number; embeddingSpace: string };

/** A stored chunk without its vector, to be embedded again. */
export type SourceChunk = Omit<KnowledgeChunkEntity, 'embedding' | 'embeddingSpace'> & { _id: Types.ObjectId };

export interface VectorQuery {
  vector: number[];
  /** Only chunks embedded the same way: other vectors aren't comparable, even of the same size. */
  space: Pick<EmbeddingSpace, 'id' | 'dimensions'>;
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
 * The `knowledge_chunks` collection and its Atlas Vector Search indexes: one per vector size
 * (`embedding`, cosine, filters `embeddingSpace`, `published`, `institution`, `language`). An
 * index skips vectors of another size, so several embedding models can live side by side. Index
 * builds and newly written chunks become searchable a moment later.
 */
@Injectable()
export class KnowledgeChunksRepository implements OnModuleInit {
  private readonly logger = new Logger(KnowledgeChunksRepository.name);

  constructor(@InjectModel(KnowledgeChunkEntity.name) private readonly chunks: Model<KnowledgeChunkEntity>) {}

  async onModuleInit() {
    await this.chunks.createIndexes();
  }

  /**
   * Creates the vector index for a size, or updates it when its definition changed. Never throws:
   * without Atlas Search (a plain mongod) retrieval finds nothing and the assistant says so, but
   * the rest of the app runs.
   */
  async ensureVectorIndex(dimensions: number): Promise<void> {
    const collection = this.chunks.collection;
    const name = vectorIndexName(dimensions);
    const definition = {
      fields: [
        { type: 'vector', path: 'embedding', numDimensions: dimensions, similarity: 'cosine' },
        ...['embeddingSpace', 'published', 'institution', 'language'].map((path) => ({ type: 'filter', path })),
      ],
    };
    try {
      await this.chunks.createCollection().catch(() => undefined);
      const existing = (await collection.listSearchIndexes(name).toArray())[0] as { latestDefinition?: unknown } | undefined;
      if (!existing) {
        await collection.createSearchIndex({ name, type: 'vectorSearch', definition });
        this.logger.log(`Creating vector search index ${name}`);
      } else if (JSON.stringify(existing.latestDefinition) !== JSON.stringify(definition)) {
        await collection.updateSearchIndex(name, definition);
        this.logger.warn(`Updating vector search index ${name}`);
      }
    } catch (error) {
      this.logger.error(`Vector search index not ready: ${(error as Error).message}`);
    }
  }

  /** Whether the index exists and answers queries (tests poll this after startup). */
  async vectorIndexQueryable(dimensions: number): Promise<boolean> {
    try {
      const [index] = (await this.chunks.collection.listSearchIndexes(vectorIndexName(dimensions)).toArray()) as {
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

  // ── Embedding spaces (EmbeddingSpacesService) ──────────────────────────────

  /** Vectors stored per embedding space. */
  async countBySpace(): Promise<Map<string, number>> {
    const rows = await this.chunks.aggregate<{ _id: string | null; count: number }>([
      { $group: { _id: '$embeddingSpace', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    return new Map(rows.flatMap((row) => (row._id ? [[row._id, row.count] as const] : [])));
  }

  /** Chunks (counted once, however many vectors they have) without a vector of `space`; all of them for null. */
  async countMissing(space: string | null): Promise<number> {
    const [row] = await this.chunks.aggregate<{ count: number }>([...withoutSpace(space), { $count: 'count' }]);
    return row?.count ?? 0;
  }

  /** Up to `limit` stored chunks that `space` misses, by id. */
  async findMissing(space: string, limit: number): Promise<Types.ObjectId[]> {
    const rows = await this.chunks.aggregate<{ source: Types.ObjectId }>([...withoutSpace(space), { $limit: limit }]);
    return rows.map((row) => row.source);
  }

  async findSources(ids: Types.ObjectId[]): Promise<SourceChunk[]> {
    return this.chunks.find({ _id: { $in: ids } }, { embedding: 0, embeddingSpace: 0, createdAt: 0, updatedAt: 0, __v: 0 }).lean<SourceChunk[]>();
  }

  /** Stores the same chunks with vectors of another space. Writing one twice keeps the first. */
  async insertCopies(sources: SourceChunk[], vectors: number[][], embeddingSpace: string): Promise<void> {
    const key = ({ documentId, ingestRun, index }: SourceChunk) => ({ documentId, ingestRun, index, embeddingSpace });
    await this.chunks.bulkWrite(
      sources.map((source, i) => {
        const { _id, ...fields } = source;
        const { documentId: _d, ingestRun: _r, index: _i, ...rest } = fields;
        return { updateOne: { filter: key(source), update: { $setOnInsert: { ...rest, embedding: vectors[i] } }, upsert: true } };
      }),
    );
    // Replaced by a newer ingestion meanwhile: its clean-up may have run before these were written.
    const kept = new Set((await this.chunks.find({ _id: { $in: sources.map((source) => source._id) } }, { _id: 1 }).lean()).map((row) => String(row._id)));
    const gone = sources.filter((source) => !kept.has(String(source._id)));
    if (gone.length) await this.chunks.deleteMany({ $or: gone.map(key) });
  }

  async deleteSpace(embeddingSpace: string): Promise<number> {
    return (await this.chunks.deleteMany({ embeddingSpace })).deletedCount;
  }

  /**
   * Chunks stored before the space was recorded: theirs is `current` when the document names the
   * same model and the vector has its size; any other is marked `legacy:...`, which never matches.
   */
  async labelUnmarked(current: EmbeddingSpace): Promise<number> {
    const unmarked = { embeddingSpace: { $exists: false } };
    const documentIds: string[] = await this.chunks.distinct('documentId', unmarked);
    let labelled = 0;
    for (const documentId of documentIds) {
      const document = await this.chunks.db
        .collection('knowledge_documents')
        .findOne<{ embeddingModel?: string }>({ _id: new Types.ObjectId(documentId) }, { projection: { embeddingModel: 1 } });
      const model = document?.embeddingModel ?? 'unknown';
      const same = model === current.model ? { documentId, ...unmarked, embedding: { $size: current.dimensions } } : null;
      if (same) labelled += (await this.chunks.updateMany(same, { $set: { embeddingSpace: current.id } })).modifiedCount;
      labelled += (await this.chunks.updateMany({ documentId, ...unmarked }, { $set: { embeddingSpace: `legacy:${model}` } })).modifiedCount;
    }
    return labelled;
  }

  /** Nearest chunks by cosine similarity, best first, with their scores. */
  async search(query: VectorQuery): Promise<ChunkHit[]> {
    const filter: Record<string, unknown> = { embeddingSpace: query.space.id };
    if (query.publishedOnly !== false) filter.published = true;
    if (query.institution) filter.institution = { $in: [query.institution, ALL_INSTITUTIONS] };
    if (query.language) filter.language = query.language;
    const pipeline: PipelineStage[] = [
      {
        $vectorSearch: {
          index: vectorIndexName(query.space.dimensions),
          path: 'embedding',
          queryVector: query.vector,
          numCandidates: Math.max(50, query.k * 20),
          limit: query.k,
          filter,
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

/** Each chunk once, with one of its stored rows, when none of them is in `space`. */
function withoutSpace(space: string | null): PipelineStage[] {
  return [
    {
      $group: {
        _id: { documentId: '$documentId', ingestRun: '$ingestRun', index: '$index' },
        spaces: { $addToSet: '$embeddingSpace' },
        source: { $first: '$_id' },
      },
    },
    ...(space === null ? [] : [{ $match: { spaces: { $ne: space } } }]),
  ];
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
