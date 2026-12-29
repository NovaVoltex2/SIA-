import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminEmbeddingsController } from './admin-embeddings.controller.js';
import { AdminKnowledgeController } from './admin-knowledge.controller.js';
import { EmbeddingSpaceEntity, EmbeddingSpaceSchema } from './embedding-space.schema.js';
import { EmbeddingSpacesService } from './embedding-spaces.service.js';
import { IngestionScheduler, KnowledgeIngestJobHandler, QueueIngestionScheduler } from './ingestion.scheduler.js';
import { KnowledgeChunksRepository } from './knowledge-chunks.repository.js';
import { KnowledgeDocumentsRepository } from './knowledge-documents.repository.js';
import { KnowledgeIngestionService } from './knowledge-ingestion.service.js';
import { KnowledgePolicy } from './knowledge.policy.js';
import { StalledIngestion } from './stalled-ingestion.js';
import {
  KnowledgeChunkEntity,
  KnowledgeChunkSchema,
  KnowledgeDocumentEntity,
  KnowledgeDocumentSchema,
} from './knowledge.schema.js';
import { KnowledgeService } from './knowledge.service.js';
import { RetrievalService } from './retrieval.service.js';

/**
 * Knowledge base (SIA Intelligence): admin-managed documents in the documents bucket (the
 * `documents` disk registered by FilesModule), ingested into `knowledge_chunks` with an Atlas
 * Vector Search index, and `RetrievalService` for grounded answers. Ingestion runs as the
 * `knowledge.ingest` job on the `jobs` queue (worker); tests bind InProcessIngestionScheduler.
 * `EmbeddingSpacesService` changes the embedding model (`knowledge.reindex` job).
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: KnowledgeDocumentEntity.name, schema: KnowledgeDocumentSchema },
      { name: KnowledgeChunkEntity.name, schema: KnowledgeChunkSchema },
      { name: EmbeddingSpaceEntity.name, schema: EmbeddingSpaceSchema },
    ]),
  ],
  controllers: [AdminKnowledgeController, AdminEmbeddingsController],
  providers: [
    KnowledgeDocumentsRepository,
    KnowledgeChunksRepository,
    EmbeddingSpacesService,
    KnowledgeIngestionService,
    KnowledgeService,
    RetrievalService,
    KnowledgePolicy,
    { provide: IngestionScheduler, useClass: QueueIngestionScheduler },
    KnowledgeIngestJobHandler,
    StalledIngestion,
  ],
  exports: [RetrievalService, KnowledgeIngestionService, StalledIngestion],
})
export class KnowledgeModule {}
