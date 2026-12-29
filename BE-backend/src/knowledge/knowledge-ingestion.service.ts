import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import { randomUUID } from 'node:crypto';
import { DOCUMENTS_DISK } from '../files/documents.disk.js';
import { LlmService } from '../llm/llm.service.js';
import { chunkBlocks, type TextChunk } from './chunking.js';
import { EmbeddingSpacesService } from './embedding-spaces.service.js';
import { KnowledgeChunksRepository, type NewChunk } from './knowledge-chunks.repository.js';
import { KnowledgeDocumentsRepository } from './knowledge-documents.repository.js';
import {
  chunkEmbeddingText,
  EMBED_BATCH_SIZE,
  KnowledgeEvents,
  type KnowledgeDocument,
  type KnowledgeEventPayload,
} from './knowledge.types.js';
import { ExtractionError, extractText } from './text-extraction.js';

export type IngestionOutcome = 'ingested' | 'skipped' | 'failed';

/**
 * Turns an uploaded knowledge document into searchable chunks: read the file from S3, extract
 * text, chunk, embed, store. Idempotent and safe to run twice at once: a run first claims the
 * document (`uploaded` → `processing`, conditionally), so a duplicate delivery is `skipped`.
 * Failures are recorded on the document (`failed`, `error`) and never thrown, so a queue
 * doesn't retry a file that can't be read; re-ingest it once fixed.
 */
@Injectable()
export class KnowledgeIngestionService {
  private readonly logger = new Logger(KnowledgeIngestionService.name);

  constructor(
    private readonly documents: KnowledgeDocumentsRepository,
    private readonly chunks: KnowledgeChunksRepository,
    private readonly llm: LlmService,
    @InjectDisk(DOCUMENTS_DISK) private readonly disk: StorageDisk,
    private readonly events: EventEmitter2,
    private readonly spaces: EmbeddingSpacesService,
  ) {}

  async ingest(documentId: string): Promise<IngestionOutcome> {
    const run = randomUUID();
    const document = await this.documents.claimForIngestion(documentId, run);
    if (!document) return 'skipped';

    try {
      const data = await this.read(document.objectKey);
      const blocks = await extractText(data, document.contentType);
      const pieces = chunkBlocks(blocks);
      const { vectors, space } = await this.embed(document, pieces);
      await this.chunks.insertMany(
        pieces.map((piece, i): NewChunk => ({
          documentId: document.id,
          documentVersion: document.version,
          ingestRun: run,
          index: piece.index,
          text: piece.text,
          tokenCount: piece.tokenCount,
          embedding: vectors[i],
          embeddingSpace: space.id,
          title: document.title,
          institution: document.institution,
          language: document.language,
          published: document.published,
          ...(piece.page !== undefined && { page: piece.page }),
          ...(piece.pageEnd !== undefined && { pageEnd: piece.pageEnd }),
          ...(piece.heading && { heading: piece.heading }),
        })),
      );
      const finished = await this.documents.finishIngestion(document.id, run, {
        status: 'ready',
        version: document.version,
        chunkCount: pieces.length,
        embeddingModel: space.model,
      });
      if (!finished) {
        // Superseded meanwhile (deleted, or reclaimed after looking stale): drop this run's chunks.
        await this.chunks.deleteRun(document.id, run).catch(() => undefined);
        return 'skipped';
      }
      await this.chunks.deleteOtherRuns(document.id, run);
      // Publishing may have changed while this ran: the document's flag wins.
      await this.chunks.syncDocumentFields(document.id, { published: finished.published });
      await this.spaces
        .scheduleOthers(space.id)
        .catch((error: Error) => this.logger.error(`Scheduling the other embedding models failed: ${error.message}`));
      this.emit(KnowledgeEvents.ingested, { documentId: document.id, version: document.version, chunkCount: pieces.length });
      return 'ingested';
    } catch (error) {
      const message =
        error instanceof ExtractionError ? error.message : `Ingestion failed (${(error as Error).name ?? 'Error'})`;
      this.logger.error(`Ingestion of knowledge document ${document.id} failed: ${(error as Error).message}`);
      await this.documents.finishIngestion(document.id, run, { status: 'failed', error: message });
      this.emit(KnowledgeEvents.ingestionFailed, { documentId: document.id, version: document.version });
      return 'failed';
    }
  }

  private async read(key: string): Promise<Buffer> {
    const download = await this.disk.get(key);
    const parts: Buffer[] = [];
    for await (const part of download.body) parts.push(part as Buffer);
    return Buffer.concat(parts);
  }

  /** One model for the whole document, even if it is switched meanwhile. */
  private async embed(document: KnowledgeDocument, pieces: TextChunk[]) {
    const model = await this.llm.currentEmbeddings();
    const vectors: number[][] = [];
    for (let start = 0; start < pieces.length; start += EMBED_BATCH_SIZE) {
      const batch = pieces.slice(start, start + EMBED_BATCH_SIZE).map((piece) => chunkEmbeddingText({ ...piece, title: document.title }));
      vectors.push(...(await this.llm.embedDocuments(batch, model)).vectors);
    }
    return { vectors, space: model.space };
  }

  private emit(name: string, payload: KnowledgeEventPayload) {
    try {
      this.events.emit(name, payload);
    } catch (error) {
      this.logger.error(`Listener for ${name} failed`, error as Error);
    }
  }
}
