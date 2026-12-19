/** The queues the app uses; their URLs come from `sqsConfig()` (env `SQS_QUEUE_URL_*`). */
export const QUEUE_NAMES = ['notifications', 'jobs'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/**
 * Every message body: JSON with a unique `id` (used to skip redeliveries), a `type` that picks
 * the handler, and a payload of ids and flags only. Never put personal or case content in a
 * payload: queue bodies are not encrypted by the app and end up in dead-letter queues.
 */
export interface QueueEnvelope<P = unknown> {
  id: string;
  type: string;
  payload: P;
  /** ISO 8601. */
  createdAt: string;
}

export interface SendOptions {
  /** Up to 900 (SQS limit). Longer delays belong in a database row plus the sweeper/scheduler. */
  delaySeconds?: number;
  /**
   * The envelope id: sending the same id twice delivers (at most) once, since handled ids are
   * skipped. On a FIFO queue it is also the `MessageDeduplicationId`.
   */
  dedupeId?: string;
}

export interface MessageContext {
  queue: QueueName;
  /** How many times SQS has handed out this message, 1 the first time. */
  receiveCount: number;
  /** Aborted when the app shuts down: long handlers should stop and let SQS redeliver. */
  signal: AbortSignal;
}

export type MessageHandler<P = unknown> = (
  payload: P,
  envelope: QueueEnvelope<P>,
  context: MessageContext,
) => Promise<void>;

/** What `QueueService` runs on, from config (overridable in tests via `QUEUE_OPTIONS`). */
export interface QueueOptions {
  region: string;
  endpoint?: string;
  queues: Record<QueueName, string>;
  /** Poll the queues that have handlers. Off in the API, on in the worker. */
  consumersEnabled: boolean;
  /** Messages handled at the same time, per queue. */
  concurrency: number;
  /** Long-poll wait, 0–20 s. */
  waitTimeSeconds: number;
  /** How long a received message stays hidden while it is handled (extended while it runs). */
  visibilityTimeoutSeconds: number;
}

export const QUEUE_OPTIONS = Symbol('QUEUE_OPTIONS');
