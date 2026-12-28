import { Injectable, Logger } from '@nestjs/common';
import { IngestionScheduler } from './ingestion.scheduler.js';
import { KnowledgeDocumentsRepository } from './knowledge-documents.repository.js';
import { MAX_INGESTION_SWEEPS, STALE_PROCESSING_MS } from './knowledge.types.js';

/**
 * Documents left `uploaded` (the job was lost) or `processing` (the worker stopped mid-run) for
 * longer than STALE_PROCESSING_MS are scheduled again, at most MAX_INGESTION_SWEEPS times: a file
 * that keeps crashing the worker then becomes `failed` instead of crashing it forever.
 */
@Injectable()
export class StalledIngestion {
  private readonly logger = new Logger(StalledIngestion.name);

  constructor(
    private readonly documents: KnowledgeDocumentsRepository,
    private readonly scheduler: IngestionScheduler,
  ) {}

  async run(now = new Date()): Promise<{ rescheduled: number; failed: number }> {
    const before = new Date(now.getTime() - STALE_PROCESSING_MS);
    const failed = await this.documents.failStalled(before);
    let rescheduled = 0;
    for (const id of await this.documents.findStalled(before)) {
      // Conditional: skipped when a worker picked the document up since it was found.
      if (!(await this.documents.countSweep(id, before))) continue;
      await this.scheduler.schedule(id);
      rescheduled++;
    }
    if (failed || rescheduled) this.logger.warn('Stalled knowledge documents', { rescheduled, failed, max: MAX_INGESTION_SWEEPS });
    return { rescheduled, failed };
  }
}
