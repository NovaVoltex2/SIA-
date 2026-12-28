import { CreateQueueCommand, DeleteQueueCommand, SQSClient } from '@aws-sdk/client-sqs';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { clientOptions, sqsConfig } from '../src/aws/aws.config.js';
import { envSchema, type Env } from '../src/config/env.schema.js';
import { CategoriesRepository } from '../src/network/categories.repository.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { NotificationsService } from '../src/notifications/notifications.service.js';
import { QUEUE_OPTIONS, type QueueOptions } from '../src/queue/queue.types.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

const MAILPIT = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025/api/v1';
const DESCRIPTION = `Private details ${randomUUID()}: my landlord keeps the deposit.`;
const TITLE = 'Deposit not returned (notification suite)';

interface MailpitSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

/** Polls until `check` returns a value (or stops throwing). */
async function eventually<T>(check: () => Promise<T | undefined | null | false>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw lastError ?? new Error('Timed out waiting');
}

async function mailsTo(address: string): Promise<MailpitSummary[]> {
  const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${address}"`)}`);
  if (!res.ok) throw new Error(`Mailpit search answered ${res.status}`);
  return ((await res.json()) as { messages: MailpitSummary[] }).messages;
}

/**
 * Notifications end to end: Response events → rows → SQS → the consumer (enabled in this test
 * app, on queues of its own) → email in Mailpit. Needs MongoDB, ElasticMQ and Mailpit.
 */
describe('Notifications (e2e)', () => {
  const sqs = new SQSClient(clientOptions(sqsConfig(new ConfigService<Env, true>(envSchema.parse(process.env)))));
  const suffix = randomUUID().slice(0, 8);
  const queueUrls: string[] = [];
  let t: TestApp;
  let db: Connection;
  let admin: SignedInUser;
  let officer: SignedInUser;
  let providerA: string;
  let staffA: SignedInUser;
  let staffB: SignedInUser;

  beforeAll(async () => {
    // Own queues: the shared test queues may hold other suites' messages.
    for (const name of [`sia-notifications-e2e-${suffix}`, `sia-jobs-e2e-${suffix}`]) {
      const { QueueUrl } = await sqs.send(
        new CreateQueueCommand({ QueueName: name, Attributes: { VisibilityTimeout: '10' } }),
      );
      queueUrls.push(QueueUrl!);
    }

    t = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(QUEUE_OPTIONS).useFactory({
          factory: (): QueueOptions => {
            const sqsSettings = sqsConfig(new ConfigService<Env, true>(envSchema.parse(process.env)));
            return {
              region: sqsSettings.region,
              ...(sqsSettings.endpoint && { endpoint: sqsSettings.endpoint }),
              queues: { notifications: queueUrls[0], jobs: queueUrls[1] },
              consumersEnabled: true,
              concurrency: 5,
              waitTimeSeconds: 1,
              visibilityTimeoutSeconds: 10,
            };
          },
        }),
    });
    db = t.app.get<Connection>(getConnectionToken());

    await t.app.get(CategoriesRepository).createIfMissing({
      slug: 'housing',
      label: 'Housing',
      sensitivity: 'low',
      defaultUrgency: 'medium',
    });
    const providers = t.app.get(ProvidersRepository);
    const make = (name: string) =>
      providers.create({
        name,
        type: 'legal',
        categories: ['housing'],
        locations: [],
        contact: { email: 'p@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      });
    providerA = (await make('Notifications Test Clinic A')).id;
    const providerB = (await make('Notifications Test Clinic B')).id;

    admin = await t.signedIn(['admin']);
    officer = await t.signedIn(['rights_officer']);
    staffA = await t.signedIn(['provider'], { providerId: providerA });
    staffB = await t.signedIn(['provider'], { providerId: providerB });
  });

  afterAll(async () => {
    await t?.app.close();
    for (const url of queueUrls) await sqs.send(new DeleteQueueCommand({ QueueUrl: url })).catch(() => undefined);
  });

  const rowsFor = (userId: string) =>
    db.collection('notifications').find({ userId }).sort({ _id: 1 }).toArray();

  async function submit(student: SignedInUser) {
    const res = await t.http
      .post('/api/v1/requests')
      .set(student.auth)
      .send({ category: 'housing', title: TITLE, description: DESCRIPTION })
      .expect(201);
    return res.body.ref as string;
  }

  /** Triage proposes provider A (consent needed → student). Returns the referral id. */
  async function propose(ref: string) {
    const res = await t.http
      .post(`/api/v1/triage/requests/${ref}/referrals`)
      .set(admin.auth)
      .send({ providerId: providerA })
      .expect(200);
    return res.body.referrals.at(-1).id as string;
  }

  async function inbox(user: SignedInUser, query = '') {
    const res = await t.http.get(`/api/v1/notifications${query}`).set(user.auth).expect(200);
    return res.body.items as { id: string; type: string; ref: string; title: string; body: string; read: boolean }[];
  }

  it('notifies the right people of response actions, and nobody else', async () => {
    const student = await t.signedIn(['student']);
    const other = await t.signedIn(['student']);
    const ref = await submit(student);
    const referralId = await propose(ref);

    const consent = await eventually(async () =>
      (await inbox(student)).find((item) => item.type === 'referral.consent_needed'),
    );
    expect(consent).toMatchObject({ ref, read: false, title: 'Your consent is needed' });
    expect(consent.body).toContain(ref);

    await t.http
      .post(`/api/v1/requests/${ref}/referrals/${referralId}/consent`)
      .set(student.auth)
      .send({ scopes: ['share_summary'] })
      .expect(200);

    // Provider A's staff hear about the referral; provider B's staff and the student don't.
    const sent = await eventually(async () =>
      (await inbox(staffA)).find((item) => item.type === 'referral.sent' && item.ref === ref),
    );
    expect(sent.body).toBe(`You have a new referral (${ref}). Sign in to view it.`);
    expect((await inbox(staffB)).some((item) => item.ref === ref)).toBe(false);
    expect((await inbox(other)).length).toBe(0);
    expect((await inbox(student)).some((item) => item.type === 'referral.sent')).toBe(false);

    // A message from the provider reaches the student, not its author.
    await t.http
      .post(`/api/v1/portal/referrals/${referralId}/messages`)
      .set(staffA.auth)
      .send({ body: 'Please bring your lease. (private message text)' })
      .expect(201);
    await eventually(async () => (await inbox(student)).find((item) => item.type === 'message.new'));
    expect((await inbox(staffA)).some((item) => item.type === 'message.new')).toBe(false);

    // Nothing sensitive is stored on any row.
    const stored = JSON.stringify(await rowsFor(student.user.id));
    expect(stored).not.toContain('landlord');
    expect(stored).not.toContain('private message');
    expect(stored).not.toContain(TITLE);
  });

  it('delivers the email through the queue and the consumer, with no case content', async () => {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    await propose(ref);

    const [summary] = await eventually(async () => {
      const mails = await mailsTo(student.email);
      return mails.length ? mails : undefined;
    }, 20_000);
    expect(summary.Subject).toBe('SIA: Your consent is needed');
    const message = (await (await fetch(`${MAILPIT}/message/${summary.ID}`)).json()) as { Text: string; HTML: string };
    expect(message.Text).toContain(ref);
    for (const part of [message.Text, message.HTML]) {
      expect(part).not.toContain('landlord');
      expect(part).not.toContain(TITLE);
      expect(part).not.toContain('Notifications Test Clinic');
    }

    const email = await eventually(async () => {
      const row = (await rowsFor(student.user.id)).find((r) => r.channel === 'email');
      return row?.status === 'sent' ? row : undefined;
    });
    expect(email).toMatchObject({ templateKey: 'referral.consent_needed', attempts: 1, data: { ref } });
  });

  it('respects preferences: channels, language and SMS without a provider', async () => {
    const student = await t.signedIn(['student']);
    await t.http
      .put('/api/v1/notifications/preferences')
      .set(student.auth)
      .send({ language: 'fr', defaultChannels: ['in_app'], events: { 'referral.consent_needed': ['sms'] }, phone: '+237650000000' })
      .expect(200);
    const prefs = await t.http.get('/api/v1/notifications/preferences').set(student.auth).expect(200);
    expect(prefs.body).toEqual({
      language: 'fr',
      defaultChannels: ['in_app'],
      events: { 'referral.consent_needed': ['sms'] },
      quietHours: null,
      phone: '+237650000000',
    });

    const ref = await submit(student);
    await propose(ref);
    const item = await eventually(async () => (await inbox(student)).find((i) => i.type === 'referral.consent_needed'));
    expect(item.title).toBe('Votre consentement est requis');

    const rows = await eventually(async () => {
      const found = await rowsFor(student.user.id);
      return found.length >= 2 ? found : undefined;
    });
    // No email (not chosen); SMS skipped since Africa's Talking isn't configured in tests.
    expect(rows.map((row) => [row.channel, row.status]).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([
      ['in_app', 'sent'],
      ['sms', 'skipped'],
    ]);
    expect(await mailsTo(student.email)).toEqual([]);
  });

  it('holds email during quiet hours, except for critical notifications', async () => {
    const user = await t.signedIn(['rights_officer']);
    await t.http
      .put('/api/v1/notifications/preferences')
      .set(user.auth)
      .send({ quietHours: { start: '00:00', end: '23:59', timeZone: 'UTC' } })
      .expect(200);
    const service = t.app.get(NotificationsService);
    const now = new Date();
    // Inside 00:00–23:59 UTC unless the test runs in the last minute of the day.
    if (now.getUTCHours() === 23 && now.getUTCMinutes() === 59) return;

    const [, held] = await service.dispatch(user.user.id, 'message.new', { ref: 'SIA-2026-999001' }, 'high');
    expect(held).toMatchObject({ channel: 'email', status: 'pending' });
    expect(held.notBefore).toBeInstanceOf(Date);

    const [, urgent] = await service.dispatch(user.user.id, 'request.escalated', { ref: 'SIA-2026-999002' }, 'critical');
    expect(urgent.notBefore).toBeUndefined();
    await eventually(async () => (await mailsTo(user.email)).find((m) => m.Subject === 'SIA: Urgent: request escalated'));
  });

  it('keeps notifications private to their user', async () => {
    const student = await t.signedIn(['student']);
    const ref = await submit(student);
    await propose(ref);
    const mine = await eventually(async () => (await inbox(student))[0]);

    await t.http.post(`/api/v1/notifications/${mine.id}/read`).set(officer.auth).expect(404);
    expect((await inbox(officer)).some((item) => item.id === mine.id)).toBe(false);
    await t.http.post('/api/v1/notifications/read-all').set(officer.auth).expect(200);
    expect((await inbox(student))[0].read).toBe(false);
    await t.http.get('/api/v1/notifications').expect(401);
  });

  it('counts, reads and reads all', async () => {
    const student = await t.signedIn(['student']);
    const service = t.app.get(NotificationsService);
    await service.dispatch(student.user.id, 'request.resolved', { ref: 'SIA-2026-999010' });
    await service.dispatch(student.user.id, 'referral.accepted', { ref: 'SIA-2026-999011' });

    const count = () => t.http.get('/api/v1/notifications/unread-count').set(student.auth).expect(200);
    expect((await count()).body).toEqual({ count: 2 });

    const [newest] = await inbox(student);
    expect(newest.type).toBe('referral.accepted');
    const read = await t.http.post(`/api/v1/notifications/${newest.id}/read`).set(student.auth).expect(200);
    expect(read.body).toMatchObject({ id: newest.id, read: true });
    expect((await count()).body).toEqual({ count: 1 });
    expect((await inbox(student, '?unread=true')).map((item) => item.type)).toEqual(['request.resolved']);

    const all = await t.http.post('/api/v1/notifications/read-all').set(student.auth).expect(200);
    expect(all.body).toEqual({ updated: 1 });
    expect((await count()).body).toEqual({ count: 0 });
  });

  it('validates preferences', async () => {
    const student = await t.signedIn(['student']);
    const put = (body: object) => t.http.put('/api/v1/notifications/preferences').set(student.auth).send(body);
    await put({ phone: '650000000' }).expect(400);
    await put({ quietHours: { start: '25:00', end: '07:00' } }).expect(400);
    await put({ quietHours: { start: '22:00', end: '07:00', timeZone: 'Mars/Olympus' } }).expect(400);
    await put({ defaultChannels: ['pigeon'] }).expect(400);
    await put({ events: { 'not.a.template': ['email'] } }).expect(400);
  });

  it('re-enqueues stuck pending rows from the sweeper', async () => {
    const student = await t.signedIn(['student']);
    const longAgo = new Date(Date.now() - 60 * 60_000);
    const { insertedId } = await db.collection('notifications').insertOne({
      userId: student.user.id,
      channel: 'email',
      templateKey: 'request.resolved',
      data: { ref: 'SIA-2026-999020' },
      priority: 'normal',
      status: 'pending',
      attempts: 0,
      enqueuedAt: longAgo,
      createdAt: longAgo,
      updatedAt: longAgo,
    });

    expect(await t.app.get(NotificationsService).sweep(10)).toBeGreaterThanOrEqual(1);
    await eventually(async () => {
      const row = await db.collection('notifications').findOne({ _id: insertedId });
      return row?.status === 'sent';
    });
    expect((await mailsTo(student.email)).map((m) => m.Subject)).toEqual(['SIA: Request resolved']);
  });

  it('streams new in-app notifications over SSE', async () => {
    const student = await t.signedIn(['student']);
    await new Promise<void>((resolve) => t.app.getHttpServer().listen(0, '127.0.0.1', resolve));
    const { port } = t.app.getHttpServer().address() as AddressInfo;
    const abort = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/notifications/stream`, {
        headers: student.auth,
        signal: abort.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let received = '';
      const readUntil = async (marker: string) => {
        while (!received.includes(marker)) {
          const { value, done } = await reader.read();
          if (done) throw new Error(`stream ended before ${marker}`);
          received += value;
        }
      };
      await readUntil('event: ready');
      // The change stream opens asynchronously; give it a moment before writing.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await t.app.get(NotificationsService).dispatch(student.user.id, 'message.new', { ref: 'SIA-2026-999030' });
      await readUntil('SIA-2026-999030');
      expect(received).toContain('event: notification');
      expect(received).toContain('You have a new message about request SIA-2026-999030');

      // Another user's notification doesn't show up on this stream.
      const other = await t.signedIn(['student']);
      await t.app.get(NotificationsService).dispatch(other.user.id, 'message.new', { ref: 'SIA-2026-999031' });
      await new Promise((resolve) => setTimeout(resolve, 500));
      await t.app.get(NotificationsService).dispatch(student.user.id, 'message.new', { ref: 'SIA-2026-999032' });
      await readUntil('SIA-2026-999032');
      expect(received).not.toContain('SIA-2026-999031');
    } finally {
      abort.abort();
    }
  });
});
