import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type { QueueService } from '../queue/queue.service.js';
import type { UsersRepository } from '../users/users.repository.js';
import type { WhatsAppChannel } from '../whatsapp/whatsapp.channel.js';
import { PermanentDeliveryError, type NotificationChannel } from './channels/channel.types.js';
import type { SmsSender } from './channels/sms.channel.js';
import { NotificationDelivery } from './notification-delivery.service.js';
import { defaultPrefs, type Notification, type NotificationPrefs } from './notification.types.js';
import type {
  NewNotification,
  NotificationPrefsRepository,
  NotificationsRepository,
} from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';

function setup(prefs: NotificationPrefs[] = [], smsConfigured = false, whatsappEnabled = false) {
  const inserted: NewNotification[] = [];
  const notifications = {
    insertMany: vi.fn(async (rows: NewNotification[]) => {
      inserted.push(...rows);
      return rows.map((row, i) => ({ ...row, id: `n${i}`, attempts: 0, createdAt: new Date(), updatedAt: new Date() }));
    }),
    markEnqueued: vi.fn(),
  };
  const prefsRepo = {
    findMany: vi.fn(async () => new Map(prefs.map((p) => [p.userId, p]))),
  };
  const queue = { send: vi.fn(async () => 'id') };
  const sms = { configured: smsConfigured } as SmsSender;
  const service = new NotificationsService(
    notifications as unknown as NotificationsRepository,
    prefsRepo as unknown as NotificationPrefsRepository,
    queue as unknown as QueueService,
    { get: () => 10 } as unknown as ConfigService<Env, true>,
    sms,
    { enabled: whatsappEnabled } as WhatsAppChannel,
  );
  return { service, inserted, queue };
}

describe('NotificationsService.dispatch', () => {
  it('writes in-app (sent) and email (pending, enqueued) by default, storing only the ref', async () => {
    const { service, inserted, queue } = setup();
    await service.dispatch(['u1', 'u1'], 'referral.accepted', { ref: 'SIA-2026-000001', extra: 'x' } as never, 'high');
    expect(inserted.map((row) => [row.userId, row.channel, row.status])).toEqual([
      ['u1', 'in_app', 'sent'],
      ['u1', 'email', 'pending'],
    ]);
    expect(inserted.every((row) => JSON.stringify(row.data) === '{"ref":"SIA-2026-000001"}')).toBe(true);
    expect(queue.send).toHaveBeenCalledTimes(1);
    expect(queue.send).toHaveBeenCalledWith('notifications', 'notification.deliver', { notificationId: 'n1' });
  });

  it('skips SMS without a provider or a phone, and WhatsApp without a gateway', async () => {
    const prefs = { ...defaultPrefs('u1'), defaultChannels: ['sms', 'whatsapp'] as const };
    const unconfigured = setup([{ ...prefs, defaultChannels: [...prefs.defaultChannels], phone: '+237650000000' }]);
    await unconfigured.service.dispatch('u1', 'message.new', { ref: 'r' });
    expect(unconfigured.inserted.map((row) => [row.channel, row.status, row.lastError])).toEqual([
      ['in_app', 'sent', undefined],
      ['sms', 'skipped', 'sms not configured'],
      ['whatsapp', 'skipped', 'whatsapp not configured'],
    ]);
    expect(unconfigured.queue.send).not.toHaveBeenCalled();

    const noPhone = setup([{ ...prefs, defaultChannels: ['sms'] }], true);
    await noPhone.service.dispatch('u1', 'message.new', { ref: 'r' });
    expect(noPhone.inserted[1]).toMatchObject({ channel: 'sms', status: 'skipped', lastError: 'no phone number' });

    const whatsapp = setup([{ ...prefs, defaultChannels: ['whatsapp'] }], false, true);
    await whatsapp.service.dispatch('u1', 'message.new', { ref: 'r' });
    expect(whatsapp.inserted[1]).toMatchObject({ channel: 'whatsapp', status: 'pending' });
    expect(whatsapp.queue.send).toHaveBeenCalledTimes(1);
  });

  it('holds external rows during quiet hours, without enqueueing them, unless critical', async () => {
    const quiet = { ...defaultPrefs('u1'), quietHours: { start: '00:00', end: '23:59', timeZone: 'UTC' } };
    const now = new Date();
    if (now.getUTCHours() === 23 && now.getUTCMinutes() === 59) return;
    const held = setup([quiet]);
    await held.service.dispatch('u1', 'message.new', { ref: 'r' }, 'high');
    expect(held.inserted[1]).toMatchObject({ channel: 'email', status: 'pending' });
    expect(held.inserted[1].notBefore).toBeInstanceOf(Date);
    expect(held.queue.send).not.toHaveBeenCalled();

    const critical = setup([quiet]);
    await critical.service.dispatch('u1', 'request.escalated', { ref: 'r' }, 'critical');
    expect(critical.inserted[1].notBefore).toBeUndefined();
    expect(critical.queue.send).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationDelivery', () => {
  const row: Notification = {
    id: 'n1',
    userId: 'u1',
    channel: 'email',
    templateKey: 'message.new',
    data: { ref: 'r' },
    priority: 'normal',
    status: 'pending',
    attempts: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  function delivery(claimed: Notification | null, deliver: NotificationChannel['deliver']) {
    const notifications = {
      claim: vi.fn(async () => claimed),
      finish: vi.fn(),
      release: vi.fn(),
      defer: vi.fn(),
    };
    const deliverFn = vi.fn(deliver);
    const channel: NotificationChannel = { channel: 'email', deliver: deliverFn };
    const service = new NotificationDelivery(
      { handle: vi.fn() } as unknown as QueueService,
      notifications as unknown as NotificationsRepository,
      { find: vi.fn(async () => null) } as unknown as NotificationPrefsRepository,
      { findById: vi.fn(async () => ({ id: 'u1', email: 'u1@example.edu', status: 'active' })) } as unknown as UsersRepository,
      [channel],
    );
    return { service, notifications, deliverFn };
  }

  it('does nothing when the row is already done or held by another worker', async () => {
    const { service, deliverFn, notifications } = delivery(null, async () => ({ status: 'sent' }));
    await service.deliver('n1');
    expect(deliverFn).not.toHaveBeenCalled();
    expect(notifications.finish).not.toHaveBeenCalled();
  });

  it('marks the row sent, to the address read at delivery time', async () => {
    const { service, deliverFn, notifications } = delivery(row, async () => ({ status: 'sent' }));
    await service.deliver('n1');
    expect(deliverFn).toHaveBeenCalledWith(row, { userId: 'u1', email: 'u1@example.edu', language: 'en' }, expect.any(AbortSignal));
    expect(notifications.finish).toHaveBeenCalledWith('n1', 'sent');
  });

  it('releases the row and rethrows a transient failure, so SQS retries', async () => {
    const { service, notifications } = delivery(row, async () => {
      throw new Error('421 try later');
    });
    await expect(service.deliver('n1')).rejects.toThrow('421');
    expect(notifications.release).toHaveBeenCalledWith('n1', 'Error: 421 try later');
    expect(notifications.finish).not.toHaveBeenCalled();
  });

  it('marks the row failed on a permanent error or the last attempt, without rethrowing', async () => {
    const permanent = delivery(row, async () => {
      throw new PermanentDeliveryError('invalid number');
    });
    await permanent.service.deliver('n1');
    expect(permanent.notifications.finish).toHaveBeenCalledWith('n1', 'failed', 'PermanentDeliveryError: invalid number');

    const last = delivery({ ...row, attempts: 5 }, async () => {
      throw new Error('still down');
    });
    await last.service.deliver('n1');
    expect(last.notifications.finish).toHaveBeenCalledWith('n1', 'failed', 'Error: still down');
  });

  it('defers a rate-limited row to the next window without failing or finishing it', async () => {
    const until = new Date(Date.now() + 30_000);
    const { service, notifications } = delivery(row, async () => ({
      status: 'deferred',
      until,
      reason: 'whatsapp global rate limit',
    }));
    await service.deliver('n1');
    expect(notifications.defer).toHaveBeenCalledWith('n1', until, 'whatsapp global rate limit');
    expect(notifications.finish).not.toHaveBeenCalled();
    expect(notifications.release).not.toHaveBeenCalled();
  });
});
