import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  type SQSClient,
} from '@aws-sdk/client-sqs';
import type { ProcessedMessagesStore } from './processed-messages.store.js';
import { QueueService, retryDelaySeconds } from './queue.service.js';
import type { QueueOptions } from './queue.types.js';

const options: QueueOptions = {
  region: 'eu-west-1',
  queues: { notifications: 'http://sqs/q/notifications', jobs: 'http://sqs/q/jobs' },
  consumersEnabled: true,
  concurrency: 2,
  waitTimeSeconds: 0,
  visibilityTimeoutSeconds: 30,
};

/** A fake SQS client: hands out `batches` once each, then nothing; records every other command. */
function fakeSqs(batches: { Body: string; ReceiptHandle: string; receiveCount?: number }[][]) {
  const sent: unknown[] = [];
  const client = {
    send: vi.fn(async (command: unknown, opts?: { abortSignal?: AbortSignal }) => {
      if (command instanceof ReceiveMessageCommand) {
        const batch = batches.shift();
        if (batch) {
          return {
            Messages: batch.map((m) => ({
              Body: m.Body,
              ReceiptHandle: m.ReceiptHandle,
              Attributes: { ApproximateReceiveCount: String(m.receiveCount ?? 1) },
            })),
          };
        }
        // Long poll: wait until aborted.
        await new Promise((_, reject) =>
          opts?.abortSignal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      }
      sent.push(command);
      return {};
    }),
  };
  return { client: client as unknown as SQSClient, sent };
}

function fakeStore(handled: string[] = []) {
  const ids = new Set(handled);
  return {
    has: vi.fn(async (id: string) => ids.has(id)),
    add: vi.fn(async (id: string) => void ids.add(id)),
  } as unknown as ProcessedMessagesStore & { add: ReturnType<typeof vi.fn> };
}

const envelope = (id: string, type = 'test.ping', payload: unknown = { n: 1 }) =>
  JSON.stringify({ id, type, payload, createdAt: new Date().toISOString() });

async function settle(service: QueueService) {
  await vi.waitFor(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await service.onModuleDestroy();
}

describe('QueueService', () => {
  it('sends a JSON envelope with an id, type, payload and creation time', async () => {
    const { client, sent } = fakeSqs([]);
    const service = new QueueService(options, client, fakeStore());
    const id = await service.send('jobs', 'test.ping', { n: 1 }, { delaySeconds: 5, dedupeId: 'abc' });
    expect(id).toBe('abc');
    const command = sent[0] as SendMessageCommand;
    expect(command).toBeInstanceOf(SendMessageCommand);
    expect(command.input.QueueUrl).toBe(options.queues.jobs);
    expect(command.input.DelaySeconds).toBe(5);
    expect(JSON.parse(command.input.MessageBody!)).toMatchObject({ id: 'abc', type: 'test.ping', payload: { n: 1 } });
  });

  it('runs the handler for the type and deletes the message on success', async () => {
    const { client, sent } = fakeSqs([[{ Body: envelope('m1'), ReceiptHandle: 'r1' }]]);
    const store = fakeStore();
    const service = new QueueService(options, client, store);
    const handler = vi.fn(async () => undefined);
    service.handle('jobs', 'test.ping', handler);
    service.onApplicationBootstrap();
    await vi.waitFor(() => expect(sent.some((c) => c instanceof DeleteMessageCommand)).toBe(true));
    await settle(service);
    expect(handler).toHaveBeenCalledWith({ n: 1 }, expect.objectContaining({ id: 'm1' }), expect.objectContaining({ queue: 'jobs', receiveCount: 1 }));
    expect(store.add).toHaveBeenCalledWith('m1', 'test.ping', 'jobs');
  });

  it('leaves a failed message for redelivery, hidden for a growing delay', async () => {
    const { client, sent } = fakeSqs([[{ Body: envelope('m2'), ReceiptHandle: 'r2', receiveCount: 3 }]]);
    const store = fakeStore();
    const service = new QueueService(options, client, store);
    service.handle('jobs', 'test.ping', async () => {
      throw new Error('SMTP down');
    });
    service.onApplicationBootstrap();
    await vi.waitFor(() => expect(sent.some((c) => c instanceof ChangeMessageVisibilityCommand)).toBe(true));
    await settle(service);
    expect(sent.some((c) => c instanceof DeleteMessageCommand)).toBe(false);
    const visibility = sent.find((c) => c instanceof ChangeMessageVisibilityCommand) as ChangeMessageVisibilityCommand;
    expect(visibility.input.VisibilityTimeout).toBe(retryDelaySeconds(3));
    expect(store.add).not.toHaveBeenCalled();
  });

  it('skips (and deletes) a message whose id was already handled', async () => {
    const { client, sent } = fakeSqs([[{ Body: envelope('done'), ReceiptHandle: 'r3' }]]);
    const service = new QueueService(options, client, fakeStore(['done']));
    const handler = vi.fn(async () => undefined);
    service.handle('jobs', 'test.ping', handler);
    service.onApplicationBootstrap();
    await vi.waitFor(() => expect(sent.some((c) => c instanceof DeleteMessageCommand)).toBe(true));
    await settle(service);
    expect(handler).not.toHaveBeenCalled();
  });

  it('leaves malformed messages and unknown types alone (for the DLQ)', async () => {
    const { client, sent } = fakeSqs([
      [
        { Body: 'not json', ReceiptHandle: 'r4' },
        { Body: envelope('m5', 'nobody.handles.this'), ReceiptHandle: 'r5' },
      ],
    ]);
    const service = new QueueService(options, client, fakeStore());
    service.handle('jobs', 'test.ping', vi.fn());
    service.onApplicationBootstrap();
    await settle(service);
    expect(sent.some((c) => c instanceof DeleteMessageCommand)).toBe(false);
  });

  it('only polls queues that have handlers, and not at all when consumers are off', async () => {
    const { client } = fakeSqs([]);
    const off = new QueueService({ ...options, consumersEnabled: false }, client, fakeStore());
    off.handle('jobs', 'test.ping', vi.fn());
    off.onApplicationBootstrap();
    expect(off.consuming).toBe(false);

    const on = new QueueService(options, client, fakeStore());
    on.handle('notifications', 'test.ping', vi.fn());
    on.onApplicationBootstrap();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const polled = (client.send as ReturnType<typeof vi.fn>).mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof ReceiveMessageCommand)
      .map((command) => (command as ReceiveMessageCommand).input.QueueUrl);
    expect(new Set(polled)).toEqual(new Set([options.queues.notifications]));
    await on.onModuleDestroy();
  });

  it('refuses two handlers for one type', () => {
    const service = new QueueService(options, fakeSqs([]).client, fakeStore());
    service.handle('jobs', 'test.ping', vi.fn());
    expect(() => service.handle('jobs', 'test.ping', vi.fn())).toThrow(/already registered/);
  });

  it('backs off 5, 10, 20… seconds, capped at 15 minutes', () => {
    expect([1, 2, 3, 4].map(retryDelaySeconds)).toEqual([5, 10, 20, 40]);
    expect(retryDelaySeconds(20)).toBe(900);
  });
});
