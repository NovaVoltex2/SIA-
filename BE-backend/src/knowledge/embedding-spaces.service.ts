import { ConflictException, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { AiRegistry } from '../ai/ai-registry.service.js';
import type { RouteTarget } from '../ai/ai.types.js';
import { ProviderRunner } from '../ai/provider-runner.js';
import { RoutedEmbedding } from '../ai/routed-models.js';
import { DEFAULT_RAG_MIN_SCORE, FAKE_RAG_MIN_SCORE } from '../llm/llm.config.js';
import { LlmService } from '../llm/llm.service.js';
import type { EmbeddingModel } from '../llm/llm.types.js';
import { QueueService } from '../queue/queue.service.js';
import { EmbeddingSpaceEntity } from './embedding-space.schema.js';
import { KnowledgeChunksRepository } from './knowledge-chunks.repository.js';
import { KnowledgeDocumentsRepository } from './knowledge-documents.repository.js';
import { chunkEmbeddingText } from './knowledge.types.js';
import { EMBED_BATCH_SIZE } from './knowledge.types.js';

/** The `jobs` queue message type that completes one embedding space. */
export const KNOWLEDGE_REINDEX_JOB = 'knowledge.reindex';
/** Missing chunks looked up at a time (each lookup reads the whole collection's keys). */
const LOOKUP_SIZE = EMBED_BATCH_SIZE * 20;

export interface ReindexInput {
  provider: string;
  model: string;
  dimensions: number;
  minScore?: number;
}

/**
 * Changing the embedding model safely. Vectors of different models can't be compared, so a new
 * model gets its own copy of every chunk, built in the background while the old one keeps
 * answering; only a complete copy can be put to use, and the old one stays until discarded.
 *
 *   reindex → (worker fills the space) → activate → discard the old one, or activate it again
 */
@Injectable()
export class EmbeddingSpacesService implements OnModuleInit {
  private readonly logger = new Logger(EmbeddingSpacesService.name);

  constructor(
    @InjectModel(EmbeddingSpaceEntity.name) private readonly spaces: Model<EmbeddingSpaceEntity>,
    private readonly chunks: KnowledgeChunksRepository,
    private readonly documents: KnowledgeDocumentsRepository,
    private readonly llm: LlmService,
    private readonly registry: AiRegistry,
    private readonly runner: ProviderRunner,
    private readonly queue: QueueService,
  ) {}

  async onModuleInit() {
    this.queue.handle<{ space: string }>('jobs', KNOWLEDGE_REINDEX_JOB, async (payload, _, { signal }) => this.complete(payload.space, signal));
    const { space } = await this.llm.currentEmbeddings();
    // Not awaited past creation: Atlas builds the index in the background.
    await this.chunks.ensureVectorIndex(space.dimensions);
    try {
      const labelled = await this.chunks.labelUnmarked(space);
      if (labelled) this.logger.log(`Recorded the embedding model of ${labelled} chunks stored before it was tracked`);
      const missing = await this.chunks.countMissing(space.id);
      if (missing) {
        this.logger.warn(`${missing} knowledge chunks have no vector of ${space.id} and can't be found: re-index through /admin/ai/embeddings`);
      }
    } catch (error) {
      this.logger.error(`Checking the stored embeddings failed: ${(error as Error).message}`);
    }
  }

  async status() {
    const active = (await this.llm.currentEmbeddings()).space;
    const [rows, counts, total] = await Promise.all([
      this.spaces.find().sort({ createdAt: 1 }).lean<EmbeddingSpaceEntity[]>(),
      this.chunks.countBySpace(),
      this.chunks.countMissing(null),
    ]);
    const ids = [...new Set([active.id, ...rows.map((row) => row._id), ...counts.keys()])];
    const spaces = await Promise.all(
      ids.map(async (id) => {
        const row = rows.find((candidate) => candidate._id === id);
        const dimensions = row?.dimensions ?? (id === active.id ? active.dimensions : undefined);
        const missing = await this.chunks.countMissing(id);
        const searchable = dimensions !== undefined && (await this.chunks.vectorIndexQueryable(dimensions));
        return {
          id,
          /** `unused`: left from an earlier model; can only be discarded. */
          status: id === active.id ? 'active' : !row ? 'unused' : missing || !searchable ? 'building' : 'ready',
          ...(row && { provider: row.provider, model: row.model, minScore: row.minScore }),
          ...(id === active.id && { provider: active.provider, model: active.model }),
          ...(dimensions !== undefined && { dimensions }),
          chunks: counts.get(id) ?? 0,
          missing,
          searchable,
          ...(row?.lastError && { lastError: row.lastError }),
        };
      }),
    );
    return { active: active.id, chunks: total, spaces };
  }

  /** Starts (or resumes) giving every chunk a vector of this model. Answers don't change. */
  async reindex(input: ReindexInput, userId: string) {
    const target: RouteTarget = { provider: input.provider, model: input.model, parameters: { dimensions: input.dimensions } };
    const model = await this.model(target);
    const problem = await this.registry.availability(target);
    if (problem) throw new ConflictException(problem);
    // One real call: a wrong size or a missing permission shows now, not in the background.
    await this.llm.embedDocuments(['SIA'], model).catch((error: Error) => {
      throw new ConflictException(`${input.provider}/${input.model} can't make these embeddings: ${error.message}`);
    });
    const { space } = model;
    await this.spaces.updateOne(
      { _id: space.id },
      {
        $set: {
          provider: input.provider,
          model: input.model,
          dimensions: input.dimensions,
          minScore: input.minScore ?? defaultMinScore(input.provider),
        },
        $setOnInsert: { createdBy: userId, createdAt: new Date() },
        $unset: { lastError: '' },
      },
      { upsert: true },
    );
    await this.chunks.ensureVectorIndex(input.dimensions);
    await this.schedule(space.id);
    return this.status();
  }

  /** Answers from this space from now on. Refused until every chunk is in it. */
  async activate(id: string, userId: string) {
    const row = await this.row(id);
    const active = await this.llm.currentEmbeddings();
    if (active.space.id !== id) {
      const missing = await this.chunks.countMissing(id);
      if (missing) throw new ConflictException(`${missing} chunks have no vector of this model yet: wait for re-indexing, or start it again`);
      if (!(await this.chunks.vectorIndexQueryable(row.dimensions))) throw new ConflictException('The search index for this model is still being built');
      // Keeps the present one complete too, to go back to: new documents get both.
      const { provider, model, dimensions, id: previous } = active.space;
      const minScore = active.minScore ?? this.llm.defaultMinScore;
      await this.spaces.updateOne(
        { _id: previous },
        { $setOnInsert: { provider, model, dimensions, minScore, createdBy: userId, createdAt: new Date() } },
        { upsert: true },
      );
    }
    const parameters = { dimensions: row.dimensions, minScore: row.minScore };
    await this.registry.saveRoute('embedding', { provider: row.provider, model: row.model, parameters }, [], userId);
    await this.documents.setEmbeddingModel(row.model);
    return this.status();
  }

  /** Deletes a space and its vectors. */
  async discard(id: string) {
    if ((await this.llm.currentEmbeddings()).space.id === id) throw new ConflictException('This model is in use: activate another one first');
    const { deletedCount } = await this.spaces.deleteOne({ _id: id });
    const removed = await this.chunks.deleteSpace(id);
    if (!deletedCount && !removed) throw new NotFoundException('There is no such embedding space');
    return this.status();
  }

  /** After a document was ingested with the model in use: the other spaces get it too. */
  async scheduleOthers(usedId: string): Promise<void> {
    const rows = await this.spaces.find({ _id: { $ne: usedId } }, { _id: 1 }).lean<{ _id: string }[]>();
    for (const row of rows) await this.schedule(row._id);
  }

  /** The job: embeds whatever the space misses. Safe to run twice, and to stop anywhere. */
  async complete(id: string, signal?: AbortSignal): Promise<void> {
    const row = await this.spaces.findById(id).lean<EmbeddingSpaceEntity>();
    if (!row) return;
    try {
      const model = await this.model({ provider: row.provider, model: row.model, parameters: { dimensions: row.dimensions } });
      if (model.space.id !== id) throw new Error('This model now prepares texts differently: re-index again and discard this one');
      let done = 0;
      for (;;) {
        const sources = await this.chunks.findMissing(id, LOOKUP_SIZE);
        if (!sources.length) break;
        for (let start = 0; start < sources.length; start += EMBED_BATCH_SIZE) {
          signal?.throwIfAborted();
          if (!(await this.spaces.exists({ _id: id }))) {
            // Discarded meanwhile.
            await this.chunks.deleteSpace(id);
            return;
          }
          const batch = await this.chunks.findSources(sources.slice(start, start + EMBED_BATCH_SIZE));
          if (!batch.length) continue;
          const { vectors } = await this.llm.embedDocuments(batch.map((chunk) => chunkEmbeddingText(chunk)), model);
          await this.chunks.insertCopies(batch, vectors, id);
          await this.syncDocuments([...new Set(batch.map((chunk) => chunk.documentId))]);
          done += batch.length;
        }
      }
      await this.spaces.updateOne({ _id: id }, { $unset: { lastError: '' } });
      if (done) this.logger.log(`${id}: ${done} chunks re-indexed, none missing`);
    } catch (error) {
      if (!signal?.aborted) await this.spaces.updateOne({ _id: id }, { $set: { lastError: (error as Error).message.slice(0, 300) } });
      // The queue tries again later, from where this run stopped.
      throw error;
    }
  }

  /** A document published, edited or deleted while its chunks were being copied: its state wins. */
  private async syncDocuments(ids: string[]) {
    for (const id of ids) {
      const document = await this.documents.findById(id);
      if (!document) await this.chunks.deleteForDocument(id);
      else {
        const { published, title, institution, language } = document;
        await this.chunks.syncDocumentFields(id, { published, title, institution, language });
      }
    }
  }

  private async model(target: RouteTarget): Promise<EmbeddingModel> {
    return new RoutedEmbedding(await this.registry.targetFor('embedding', target), this.runner);
  }

  private async schedule(space: string) {
    await this.queue.send('jobs', KNOWLEDGE_REINDEX_JOB, { space });
  }

  private async row(id: string): Promise<EmbeddingSpaceEntity> {
    const row = await this.spaces.findById(id).lean<EmbeddingSpaceEntity>();
    if (!row) throw new NotFoundException('There is no such embedding space: start re-indexing first');
    return row;
  }
}

const defaultMinScore = (provider: string) => (provider === 'fake' ? FAKE_RAG_MIN_SCORE : DEFAULT_RAG_MIN_SCORE);
