import type { ConfigService } from '@nestjs/config';
import type { Locks } from '@nestjs/locks';
import type { Env } from '../config/env.schema.js';
import { WHATSAPP_SWEEPER_LOCK, WhatsAppInboundSweep, WhatsAppInboundSweeper } from './whatsapp-inbound.sweeper.js';
import type { WhatsAppInboundScheduler } from './whatsapp-inbound.scheduler.js';
import { inboundSweepFilter, type WhatsAppMessagesRepository } from './whatsapp-messages.repository.js';
import { CLAIM_STALE_MS, MAX_INBOUND_SWEEPS } from './whatsapp.types.js';

describe('inboundSweepFilter', () => {
  const now = new Date('2026-12-19T10:00:00.000Z');
  const cutoff = new Date('2026-12-19T09:55:00.000Z');

  it('selects inbound messages left received, or under a stale claim, that waited past the cutoff', () => {
    expect(inboundSweepFilter(cutoff, now)).toEqual({
      direction: 'inbound',
      $and: [
        {
          $or: [
            { status: 'received' },
            { status: 'processing', claimedAt: { $lt: new Date(now.getTime() - CLAIM_STALE_MS) } },
          ],
        },
        {
          $or: [
            { lastSweptAt: { $exists: false }, createdAt: { $lt: cutoff } },
            { lastSweptAt: { $lt: cutoff } },
          ],
        },
      ],
    });
  });
});

describe('WhatsAppInboundSweep', () => {
  function setup(rows: { id: string; sweepCount: number }[]) {
    const messages = {
      findUnprocessed: vi.fn(async () => rows),
      recordSweep: vi.fn(async () => true),
      failUnprocessed: vi.fn(async () => true),
    };
    const scheduler = { schedule: vi.fn(async () => undefined) };
    const config = { get: () => 5 } as unknown as ConfigService<Env, true>;
    const sweep = new WhatsAppInboundSweep(
      config,
      messages as unknown as WhatsAppMessagesRepository,
      scheduler as unknown as WhatsAppInboundScheduler,
    );
    return { sweep, messages, scheduler };
  }

  it('re-enqueues stuck messages with a fresh queue id per sweep, counting each sweep', async () => {
    const now = new Date('2026-12-19T10:00:00.000Z');
    const { sweep, messages, scheduler } = setup([
      { id: 'm1', sweepCount: 0 },
      { id: 'm2', sweepCount: 2 },
    ]);
    expect(await sweep.sweep(5, 100, now)).toEqual({ requeued: 2, failed: 0 });
    expect(messages.findUnprocessed).toHaveBeenCalledWith(new Date('2026-12-19T09:55:00.000Z'), 100, now);
    expect(messages.recordSweep).toHaveBeenCalledWith('m1', 0, now);
    expect(scheduler.schedule).toHaveBeenCalledWith({ messageId: 'm1' }, { sweep: 1 });
    expect(scheduler.schedule).toHaveBeenCalledWith({ messageId: 'm2' }, { sweep: 3 });
  });

  it('marks a message failed once it was swept the maximum number of times', async () => {
    const { sweep, messages, scheduler } = setup([{ id: 'm1', sweepCount: MAX_INBOUND_SWEEPS }]);
    expect(await sweep.sweep(5)).toEqual({ requeued: 0, failed: 1 });
    expect(messages.failUnprocessed).toHaveBeenCalledWith('m1');
    expect(scheduler.schedule).not.toHaveBeenCalled();
  });

  it('skips a message another sweeper (or a worker) moved on in the meantime', async () => {
    const { sweep, messages, scheduler } = setup([{ id: 'm1', sweepCount: 0 }]);
    messages.recordSweep.mockResolvedValueOnce(false);
    expect(await sweep.sweep(5)).toEqual({ requeued: 0, failed: 0 });
    expect(scheduler.schedule).not.toHaveBeenCalled();
  });

  it('keeps going when one send fails', async () => {
    const { sweep, scheduler } = setup([
      { id: 'm1', sweepCount: 0 },
      { id: 'm2', sweepCount: 0 },
    ]);
    scheduler.schedule.mockRejectedValueOnce(new Error('SQS down'));
    expect(await sweep.sweep(5)).toEqual({ requeued: 1, failed: 0 });
  });
});

describe('WhatsAppInboundSweeper', () => {
  function setup(lock: { release: () => Promise<boolean> } | null) {
    const sweep = vi.fn(async () => ({ requeued: 0, failed: 0 }));
    const acquire = vi.fn(async () => lock);
    const sweeper = new WhatsAppInboundSweeper({ sweep } as unknown as WhatsAppInboundSweep, {
      acquire,
    } as unknown as Locks);
    return { sweeper, sweep, acquire };
  }

  it('sweeps under the lock and releases it, even on failure', async () => {
    const release = vi.fn(async () => true);
    const { sweeper, sweep, acquire } = setup({ release });
    sweep.mockRejectedValueOnce(new Error('db down'));
    await sweeper.run();
    expect(acquire).toHaveBeenCalledWith(WHATSAPP_SWEEPER_LOCK, expect.anything());
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('skips the run while another instance holds the lock', async () => {
    const { sweeper, sweep } = setup(null);
    await sweeper.run();
    expect(sweep).not.toHaveBeenCalled();
  });
});
