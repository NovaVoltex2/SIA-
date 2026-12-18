import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { QueueService } from '../queue/queue.service.js';
import { KnowledgeIngestionService } from './knowledge-ingestion.service.js';

/** The `jobs` queue message type that ingests one knowledge document. */
export const KNOWLEDGE_INGEST_JOB = 'knowledge.ingest';

export interface KnowledgeIngestPayload {
  documentId: string;
}

/** Runs `KnowledgeIngestionService.ingest(documentId)` later, outside the HTTP request. */
export abstract class IngestionScheduler {
  abstract schedule(documentId: string): Promise<void>;
}

/** Production binding: a `knowledge.ingest` job on the `jobs` queue, consumed by the worker. */
@Injectable()
export class QueueIngestionScheduler extends IngestionScheduler {
  constructor(private readonly queue: QueueService) {
    super();
  }

  async schedule(documentId: string): Promise<void> {
    await this.queue.send<KnowledgeIngestPayload>('jobs', KNOWLEDGE_INGEST_JOB, { documentId });
  }
}

/**
 * Registers the `knowledge.ingest` handler. It runs wherever consumers are on (the worker, or
 * the API with QUEUE_CONSUMERS_ENABLED). Ingestion records its own failures and is idempotent,
 * so the handler resolves (message deleted) unless the database itself fails (SQS retries).
 */
@Injectable()
export class KnowledgeIngestJobHandler implements OnModuleInit {
  constructor(
    private readonly queue: QueueService,
    private readonly ingestion: KnowledgeIngestionService,
  ) {}

  onModuleInit() {
    this.queue.handle<KnowledgeIngestPayload>('jobs', KNOWLEDGE_INGEST_JOB, async (payload) => {
      await this.ingestion.ingest(payload.documentId);
    });
  }
}

/**
 * Runs ingestion in this process right after the response (`setImmediate`). For tests, and for
 * a single-process setup without the worker: bind it in place of QueueIngestionScheduler.
 * `idle()` waits for the runs started so far.
 */
@Injectable()
export class InProcessIngestionScheduler extends IngestionScheduler implements OnApplicationShutdown {
  private readonly logger = new Logger(InProcessIngestionScheduler.name);
  private readonly pending = new Set<Promise<unknown>>();

  constructor(private readonly ingestion: KnowledgeIngestionService) {
    super();
  }

  async schedule(documentId: string): Promise<void> {
    const run = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => this.ingestion.ingest(documentId))
      .catch((error: unknown) => this.logger.error(`Ingestion of ${documentId} failed: ${(error as Error).message}`));
    this.pending.add(run);
    void run.finally(() => this.pending.delete(run));
  }

  async idle() {
    while (this.pending.size) await Promise.all(this.pending);
  }

  async onApplicationShutdown() {
    await this.idle();
  }
}
