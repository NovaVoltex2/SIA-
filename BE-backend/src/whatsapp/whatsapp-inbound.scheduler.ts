import { Injectable, OnModuleInit } from '@nestjs/common';
import { QueueService } from '../queue/queue.service.js';
import { WhatsAppProcessor } from './whatsapp.processor.js';
import { WHATSAPP_INBOUND_JOB } from './whatsapp.types.js';

/** The job: only our record id, so it fits a queue message (text and media stay in MongoDB/S3). */
export interface WhatsAppInboundJob {
  messageId: string;
}

/**
 * Runs inbound processing after the webhook has answered 200 (plan §2: the webhook answers
 * WuzAPI at once, the reply happens in the background). Bound to the SQS `jobs` queue below;
 * an abstract class so tests or another transport can rebind it.
 */
export abstract class WhatsAppInboundScheduler {
  /**
   * `sweep` is set when the sweeper sends the job again (1, 2…): it gets its own queue id, since
   * the first job's id may already be in the processed-id store (a copy that found the row
   * claimed and returned) and would be skipped.
   */
  abstract schedule(job: WhatsAppInboundJob, options?: { sweep?: number }): Promise<void>;
}

/**
 * Sends a `whatsapp.inbound` job to the `jobs` queue, keyed on our record id (a duplicate send
 * is skipped by the queue's processed-id store). The worker consumes it.
 */
@Injectable()
export class QueueWhatsAppInboundScheduler extends WhatsAppInboundScheduler {
  constructor(private readonly queue: QueueService) {
    super();
  }

  async schedule(job: WhatsAppInboundJob, options: { sweep?: number } = {}): Promise<void> {
    const suffix = options.sweep ? `:sweep-${options.sweep}` : '';
    await this.queue.send('jobs', WHATSAPP_INBOUND_JOB, job, {
      dedupeId: `whatsapp-inbound:${job.messageId}${suffix}`,
    });
  }
}

/**
 * The consumer side: registers the `whatsapp.inbound` handler. It runs wherever the queue
 * consumes (the worker; the API only with QUEUE_CONSUMERS_ENABLED). A throw leaves the message
 * for redelivery; the processor's claim makes concurrent copies harmless.
 */
@Injectable()
export class WhatsAppInboundJobs implements OnModuleInit {
  constructor(
    private readonly queue: QueueService,
    private readonly processor: WhatsAppProcessor,
  ) {}

  onModuleInit() {
    this.queue.handle<WhatsAppInboundJob>('jobs', WHATSAPP_INBOUND_JOB, (payload, _envelope, context) =>
      this.processor.process(payload, { finalAttempt: context.receiveCount >= MAX_RECEIVES }),
    );
  }
}

/** SQS moves a message to the DLQ after this many receives (infra/local/elasticmq.conf, Terraform). */
const MAX_RECEIVES = 5;
