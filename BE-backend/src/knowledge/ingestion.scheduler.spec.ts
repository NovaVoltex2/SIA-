import type { QueueService } from '../queue/queue.service.js';
import {
  InProcessIngestionScheduler,
  KNOWLEDGE_INGEST_JOB,
  KnowledgeIngestJobHandler,
  QueueIngestionScheduler,
} from './ingestion.scheduler.js';
import type { KnowledgeIngestionService } from './knowledge-ingestion.service.js';

describe('ingestion scheduling', () => {
  it('sends a knowledge.ingest job with the document id only', async () => {
    const send = vi.fn().mockResolvedValue('m1');
    await new QueueIngestionScheduler({ send } as unknown as QueueService).schedule('doc1');
    expect(send).toHaveBeenCalledWith('jobs', KNOWLEDGE_INGEST_JOB, { documentId: 'doc1' });
  });

  it('registers a jobs handler that runs the ingestion', async () => {
    const handlers: Record<string, (payload: unknown) => Promise<void>> = {};
    const handle = vi.fn((_queue: string, type: string, fn: (payload: unknown) => Promise<void>) => (handlers[type] = fn));
    const ingest = vi.fn().mockResolvedValue('ingested');
    new KnowledgeIngestJobHandler(
      { handle } as unknown as QueueService,
      { ingest } as unknown as KnowledgeIngestionService,
    ).onModuleInit();
    expect(handle).toHaveBeenCalledWith('jobs', KNOWLEDGE_INGEST_JOB, expect.any(Function));
    await handlers[KNOWLEDGE_INGEST_JOB]({ documentId: 'doc1' });
    expect(ingest).toHaveBeenCalledWith('doc1');
  });

  it('in process: runs after the caller returns, and idle() waits for it', async () => {
    const order: string[] = [];
    const ingestion = {
      ingest: vi.fn(async () => {
        order.push('ingest');
        return 'ingested';
      }),
    } as unknown as KnowledgeIngestionService;
    const scheduler = new InProcessIngestionScheduler(ingestion);
    await scheduler.schedule('doc1');
    order.push('returned');
    await scheduler.idle();
    expect(order).toEqual(['returned', 'ingest']);
  });
});
