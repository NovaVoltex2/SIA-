import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  type Message,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { ProcessedMessagesStore } from './processed-messages.store.js';
import {
  QUEUE_NAMES,
  QUEUE_OPTIONS,
  type MessageHandler,
  type QueueEnvelope,
  type QueueName,
  type QueueOptions,
  type SendOptions,
} from './queue.types.js';

export const SQS_CLIENT = Symbol('SQS_CLIENT');

/** How long shutdown waits for handlers in flight before aborting them (App Runner allows 30 s). */
const SHUTDOWN_GRACE_MS = 20_000;
/** Pause after a failed receive (queue unreachable), so a broken endpoint doesn't spin. */
const RECEIVE_ERROR_PAUSE_MS = 5_000;

/** Seconds a failed message stays hidden before its next attempt: 5, 10, 20, 40, 80… up to 15 min. */
export function retryDelaySeconds(receiveCount: number) {
  return Math.min(900, 5 * 2 ** Math.max(0, receiveCount - 1));
}

/**
 * SQS producer and long-polling consumer.
 *
 * - `send(queue, type, payload)` wraps the payload in a `QueueEnvelope` and sends it.
 * - `handle(type, fn)` registers the handler for a message type (call it in `onModuleInit`).
 *   One handler per type; types are global across both queues.
 * - With `consumersEnabled` (the worker), every queue that has a handler for at least one type
 *   is polled from `onApplicationBootstrap`, up to `concurrency` messages at a time.
 *
 * Delivery: a message is deleted when its handler resolves; when it throws, the message is left
 * in the queue and comes back after a growing delay (`retryDelaySeconds`), and SQS moves it to
 * the dead-letter queue after 5 receives (redrive policy from `infra:init` / Terraform).
 * Malformed bodies and unknown types are left alone too, so they end in the DLQ for inspection.
 * Handled ids are remembered for 7 days (`ProcessedMessagesStore`) and skipped when redelivered;
 * handlers must still be idempotent, since two copies can run at the same moment.
 */
@Injectable()
export class QueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private readonly handlers = new Map<string, { queue: QueueName; fn: MessageHandler<any> }>();
  private readonly stopPolling = new AbortController();
  private readonly abortHandlers = new AbortController();
  private readonly loops: Promise<void>[] = [];
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    @Inject(QUEUE_OPTIONS) private readonly options: QueueOptions,
    @Inject(SQS_CLIENT) private readonly client: SQSClient,
    private readonly processed: ProcessedMessagesStore,
  ) {}

  /** Sends a message; resolves with its envelope id. */
  async send<P>(
    queue: QueueName,
    type: string,
    payload: P,
    options: SendOptions = {},
  ): Promise<string> {
    const url = this.options.queues[queue];
    const envelope: QueueEnvelope<P> = {
      id: options.dedupeId ?? randomUUID(),
      type,
      payload,
      createdAt: new Date().toISOString(),
    };
    const fifo = url.endsWith('.fifo');
    await this.client.send(
      new SendMessageCommand({
        QueueUrl: url,
        MessageBody: JSON.stringify(envelope),
        ...(options.delaySeconds && !fifo && { DelaySeconds: Math.min(900, options.delaySeconds) }),
        ...(fifo && { MessageDeduplicationId: envelope.id, MessageGroupId: type }),
        MessageAttributes: { type: { DataType: 'String', StringValue: type } },
      }),
    );
    return envelope.id;
  }

  /** Registers the handler for `type` on `queue`. */
  handle<P>(queue: QueueName, type: string, fn: MessageHandler<P>) {
    if (this.handlers.has(type)) throw new Error(`A handler for "${type}" is already registered`);
    this.handlers.set(type, { queue, fn });
  }

  get consuming() {
    return this.loops.length > 0;
  }

  onApplicationBootstrap() {
    if (!this.options.consumersEnabled) return;
    const queues = QUEUE_NAMES.filter((queue) =>
      [...this.handlers.values()].some((handler) => handler.queue === queue),
    );
    for (const queue of queues) {
      this.logger.log(`Consuming ${queue} (${this.options.concurrency} at a time)`);
      this.loops.push(this.poll(queue, this.options.queues[queue]));
    }
  }

  /** Stops receiving, lets handlers in flight finish (then aborts them), and returns. */
  async onModuleDestroy() {
    if (!this.loops.length) return;
    this.stopPolling.abort();
    await Promise.allSettled(this.loops);
    const grace = sleep(SHUTDOWN_GRACE_MS, undefined, { ref: false }).then(() => 'timeout' as const);
    const done = Promise.allSettled(this.inFlight).then(() => 'done' as const);
    if ((await Promise.race([done, grace])) === 'timeout') {
      this.logger.warn('Handlers still running at shutdown: aborting them; SQS will redeliver');
      this.abortHandlers.abort();
      await done;
    }
    this.loops.length = 0;
  }

  private async poll(queue: QueueName, url: string) {
    const { concurrency, waitTimeSeconds, visibilityTimeoutSeconds } = this.options;
    const mine = new Set<Promise<void>>();
    const signal = this.stopPolling.signal;
    while (!signal.aborted) {
      if (mine.size >= concurrency) {
        await Promise.race(mine);
        continue;
      }
      let messages: Message[];
      try {
        const res = await this.client.send(
          new ReceiveMessageCommand({
            QueueUrl: url,
            MaxNumberOfMessages: Math.min(10, concurrency - mine.size),
            WaitTimeSeconds: waitTimeSeconds,
            VisibilityTimeout: visibilityTimeoutSeconds,
            MessageSystemAttributeNames: ['ApproximateReceiveCount'],
          }),
          { abortSignal: signal },
        );
        messages = res.Messages ?? [];
      } catch (error) {
        if (signal.aborted) break;
        this.logger.error(`Receiving from ${queue} failed: ${(error as Error).message}`);
        await sleep(RECEIVE_ERROR_PAUSE_MS, undefined, { signal }).catch(() => undefined);
        continue;
      }
      for (const message of messages) {
        const run: Promise<void> = this.process(queue, url, message).finally(() => {
          mine.delete(run);
          this.inFlight.delete(run);
        });
        mine.add(run);
        this.inFlight.add(run);
      }
    }
  }

  /** Never throws: the outcome is the message being deleted or left for redelivery. */
  private async process(queue: QueueName, url: string, message: Message) {
    const receiveCount = Number(message.Attributes?.ApproximateReceiveCount ?? 1);
    const envelope = parseEnvelope(message.Body);
    if (!envelope) {
      this.logger.error(`Malformed message ${message.MessageId} on ${queue}: left for the DLQ`);
      return;
    }
    const handler = this.handlers.get(envelope.type);
    if (!handler) {
      this.logger.error(`No handler for "${envelope.type}" (message ${envelope.id}): left for the DLQ`);
      return;
    }

    const heartbeat = setInterval(
      () => void this.setVisibility(url, message, this.options.visibilityTimeoutSeconds),
      (this.options.visibilityTimeoutSeconds * 1000) / 2,
    );
    heartbeat.unref();
    try {
      if (await this.processed.has(envelope.id)) {
        this.logger.debug(`Skipping ${envelope.type} ${envelope.id}: already handled`);
      } else {
        await handler.fn(envelope.payload, envelope, {
          queue,
          receiveCount,
          signal: this.abortHandlers.signal,
        });
        await this.processed.add(envelope.id, envelope.type, queue);
      }
      clearInterval(heartbeat);
      await this.client.send(
        new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: message.ReceiptHandle }),
      );
    } catch (error) {
      clearInterval(heartbeat);
      const delay = retryDelaySeconds(receiveCount);
      this.logger.warn(
        `${envelope.type} ${envelope.id} failed (attempt ${receiveCount}), retrying in ${delay}s: ${(error as Error).message}`,
      );
      await this.setVisibility(url, message, delay);
    }
  }

  private async setVisibility(url: string, message: Message, seconds: number) {
    try {
      await this.client.send(
        new ChangeMessageVisibilityCommand({
          QueueUrl: url,
          ReceiptHandle: message.ReceiptHandle,
          VisibilityTimeout: seconds,
        }),
      );
    } catch (error) {
      this.logger.debug(`Changing visibility failed: ${(error as Error).message}`);
    }
  }
}

function parseEnvelope(body: string | undefined): QueueEnvelope | null {
  if (!body) return null;
  try {
    const value = JSON.parse(body) as Partial<QueueEnvelope>;
    if (typeof value?.id !== 'string' || typeof value.type !== 'string') return null;
    return value as QueueEnvelope;
  } catch {
    return null;
  }
}
