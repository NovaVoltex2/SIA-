import { CreateQueueCommand, DeleteQueueCommand, SQSClient } from '@aws-sdk/client-sqs';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken } from '@nestjs/mongoose';
import { Storage } from '@nestjs/storage';
import type { Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../src/audit/audit.service.js';
import { clientOptions, sqsConfig } from '../src/aws/aws.config.js';
import { envSchema, type Env } from '../src/config/env.schema.js';
import { DOCUMENTS_DISK } from '../src/files/documents.disk.js';
import { QUEUE_OPTIONS, type QueueOptions } from '../src/queue/queue.types.js';
import { hashLinkCode, linkCodeKey } from '../src/whatsapp/link-code.js';
import { LinkCodesRepository } from '../src/whatsapp/link-codes.repository.js';
import { wuzapiSignature } from '../src/whatsapp/wuzapi/wuzapi-webhook.js';
import { fakeCameroonNumber, messageEvent, messageId, receiptEvent, SIA_NUMBER, TINY_PNG } from './fixtures/wuzapi.js';
import { createTestApp, type TestApp } from './support/test-app.js';

// Before AppModule is imported: ConfigModule reads the environment when the module loads.
const { WUZAPI_URL, HMAC_KEY } = vi.hoisted(() => {
  const values = { WUZAPI_URL: 'http://wuzapi.test:8080', HMAC_KEY: 'e2e-wuzapi-hmac-key-0123456789abcdef' };
  process.env.WUZAPI_URL = values.WUZAPI_URL;
  process.env.WUZAPI_USER_TOKEN = 'e2e-wuzapi-user-token';
  process.env.WUZAPI_WEBHOOK_HMAC_KEY = values.HMAC_KEY;
  return values;
});

interface WuzapiCall {
  path: string;
  token: string | null;
  body: Record<string, unknown>;
}

/**
 * WhatsApp end to end with WuzAPI mocked at `fetch` (no real number is ever contacted):
 * signed webhook → `whatsapp_messages` → the `whatsapp.inbound` job on a queue of this suite's
 * own (consumed in this test app) → replies sent to the mock. Needs MongoDB, ElasticMQ, RustFS.
 */
describe('WhatsApp (e2e)', () => {
  const sqs = new SQSClient(clientOptions(sqsConfig(new ConfigService<Env, true>(envSchema.parse(process.env)))));
  const suffix = randomUUID().slice(0, 8);
  const queueUrls: string[] = [];
  const calls: WuzapiCall[] = [];
  const objectKeys = new Set<string>();
  const realFetch = globalThis.fetch;
  let t: TestApp;
  let db: Connection;

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.startsWith(WUZAPI_URL)) return realFetch(input, init);
      const path = new URL(url).pathname;
      const headers = new Headers(init?.headers);
      const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
      calls.push({ path, token: headers.get('token'), body });
      const data = path.startsWith('/chat/send/')
        ? { Details: 'Sent', Id: messageId(), Timestamp: Math.floor(Date.now() / 1000) }
        : path === '/session/status'
          ? { connected: true, loggedIn: true }
          : { Details: 'ok' };
      return new Response(JSON.stringify({ code: 200, success: true, data }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    for (const name of [`sia-notifications-wa-${suffix}`, `sia-jobs-wa-${suffix}`]) {
      const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: name, Attributes: { VisibilityTimeout: '10' } }));
      queueUrls.push(QueueUrl!);
    }
    t = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(QUEUE_OPTIONS).useFactory({
          factory: (): QueueOptions => {
            const settings = sqsConfig(new ConfigService<Env, true>(envSchema.parse(process.env)));
            return {
              region: settings.region,
              ...(settings.endpoint && { endpoint: settings.endpoint }),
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
  });

  afterAll(async () => {
    if (objectKeys.size) await t?.app.get(Storage).disk(DOCUMENTS_DISK).delete([...objectKeys]).catch(() => undefined);
    await t?.app.close();
    for (const url of queueUrls) await sqs.send(new DeleteQueueCommand({ QueueUrl: url })).catch(() => undefined);
    vi.restoreAllMocks();
  });

  /** Posts a body as WuzAPI does: raw JSON, signed with the HMAC key (unless told otherwise). */
  function deliver(body: unknown, signature: string | null = wuzapiSignature(HMAC_KEY, JSON.stringify(body))) {
    const req = t.http.post('/api/v1/webhooks/whatsapp').set('content-type', 'application/json');
    if (signature !== null) req.set('x-hmac-signature', signature);
    return req.send(JSON.stringify(body));
  }

  const stored = (waMessageId: string) => db.collection('whatsapp_messages').find({ waMessageId }).toArray();
  const sendsTo = (number: string) =>
    calls.filter((call) => call.path === '/chat/send/text' && String(call.body.Phone).startsWith(number));

  async function eventually<T>(check: () => Promise<T | undefined | null | false> | T, timeoutMs = 15_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error('Timed out waiting');
  }

  async function processed(waMessageId: string) {
    return eventually(async () => {
      const [row] = await stored(waMessageId);
      return row && row.status === 'processed' ? row : null;
    });
  }

  it('stores a signed message once, encrypted, even when WuzAPI delivers it twice', async () => {
    const from = fakeCameroonNumber();
    const id = messageId();
    const text = `Bonjour SIA ${randomUUID()}`;
    const body = messageEvent({ from, text, id });

    const first = await deliver(body).expect(200);
    const second = await deliver(body).expect(200);
    expect(first.body).toEqual({ status: 'accepted' });
    expect(second.body).toEqual({ status: 'duplicate' });

    const rows = await stored(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: 'inbound', waId: from, chatJid: `${from}@s.whatsapp.net` });
    expect(rows[0].textEnc).toMatch(/^v1:/);
    expect(JSON.stringify(rows[0])).not.toContain(text);

    await processed(id);
    expect(sendsTo(from)).toHaveLength(1); // one onboarding reply, not two
  });

  it('answers 401 to a missing or wrong signature, and stores nothing', async () => {
    const id = messageId();
    const body = messageEvent({ from: fakeCameroonNumber(), text: 'forged', id });
    await deliver(body, null).expect(401);
    await deliver(body, wuzapiSignature('another-key-that-is-long-enough-0000', JSON.stringify(body))).expect(401);
    const tampered = await deliver({ ...body, extra: true }, wuzapiSignature(HMAC_KEY, JSON.stringify(body)));
    expect(tampered.status).toBe(401);
    expect(await stored(id)).toHaveLength(0);
  });

  it('drops own, group and status messages and other event types', async () => {
    const from = fakeCameroonNumber();
    const ids = [messageId(), messageId(), messageId()];
    const bodies = [
      messageEvent({ from: SIA_NUMBER, text: 'sent by SIA', id: ids[0], isFromMe: true }),
      messageEvent({ from, text: 'group chat', id: ids[1], chat: '120363025246125486@g.us' }),
      messageEvent({ from, text: 'status update', id: ids[2], chat: 'status@broadcast' }),
      { type: 'Presence', event: { From: `${from}@s.whatsapp.net` }, state: 'online' },
    ];
    for (const body of bodies) {
      expect((await deliver(body).expect(200)).body).toEqual({ status: 'ignored' });
    }
    expect(await db.collection('whatsapp_messages').countDocuments({ waMessageId: { $in: ids } })).toBe(0);
  });

  it('sends an unknown number the bilingual onboarding text, read receipt and typing first', async () => {
    const from = fakeCameroonNumber();
    const id = messageId();
    await deliver(messageEvent({ from, text: 'Hello?', id })).expect(200);
    await processed(id);

    const replies = sendsTo(from);
    expect(replies).toHaveLength(1);
    expect(replies[0].token).toBe('e2e-wuzapi-user-token');
    expect(replies[0].body.Phone).toBe(`${from}@s.whatsapp.net`);
    expect(replies[0].body.Body).toMatch(/LINK 123456/);
    expect(replies[0].body.Body).toMatch(/LIER 123456/);
    expect(calls.some((call) => call.path === '/chat/markread' && (call.body.Id as string[])[0] === id)).toBe(true);
    expect(
      calls.some((call) => call.path === '/chat/presence' && call.body.Phone === `${from}@s.whatsapp.net` && call.body.State === 'composing'),
    ).toBe(true);

    const outbound = await db.collection('whatsapp_messages').findOne({ waId: from, direction: 'outbound' });
    expect(outbound).toMatchObject({ kind: 'onboarding', status: 'sent' });

    // A read receipt from the student updates SIA's outbound message.
    await deliver(receiptEvent([outbound!.waMessageId as string], 'Read', from)).expect(200);
    const read = await db.collection('whatsapp_messages').findOne({ _id: outbound!._id });
    expect(read).toMatchObject({ status: 'read' });
    expect(read!.readAt).toBeInstanceOf(Date);
  });

  it('links a number with a code from the web app; then messages reach the handler', async () => {
    const student = await t.signedIn(['student']);
    const issued = await t.http.post('/api/v1/me/whatsapp/link-code').set(student.auth).expect(201);
    expect(issued.body.code).toMatch(/^\d{6}$/);
    expect(await db.collection('whatsapp_link_codes').findOne({ userId: student.user.id })).not.toHaveProperty('code');

    const from = fakeCameroonNumber();
    const linkId = messageId();
    await deliver(messageEvent({ from, text: `LINK ${issued.body.code}`, id: linkId })).expect(200);
    const linkRow = await processed(linkId);
    expect(linkRow.studentId).toBe(student.user.id);
    expect(sendsTo(from).at(-1)!.body.Body).toMatch(/now linked/);
    const user = await db.collection('users').findOne({ email: student.email });
    expect(user!.whatsappWaId).toBe(from);
    // The number never appears in API answers.
    const me = await t.http.get('/api/v1/auth/me').set(student.auth).expect(200);
    expect(JSON.stringify(me.body)).not.toContain(from);

    // The code was spent.
    const reuseFrom = fakeCameroonNumber();
    const reuseId = messageId();
    await deliver(messageEvent({ from: reuseFrom, text: `LINK ${issued.body.code}`, id: reuseId })).expect(200);
    await processed(reuseId);
    expect(sendsTo(reuseFrom).at(-1)!.body.Body).toMatch(/not valid or has expired/);

    // A linked student's message goes to the handler: the assistant (AgentModule is loaded), in
    // the student's single WhatsApp conversation. Its routing is covered by chat.e2e-spec.ts.
    const helloId = messageId();
    const before = sendsTo(from).length;
    await deliver(messageEvent({ from, text: 'I need help with my scholarship', id: helloId })).expect(200);
    const helloRow = await processed(helloId);
    expect(helloRow.studentId).toBe(student.user.id);
    expect(sendsTo(from).length).toBeGreaterThan(before);
    expect(sendsTo(from).at(-1)!.body.Body).not.toMatch(/now linked|SIA has received your message/);
    expect(await db.collection('conversations').countDocuments({ studentId: student.user.id, channel: 'whatsapp' })).toBe(1);

    await t.app.get(AuditService).flush();
    const linked = await db.collection('audit_logs').findOne({ action: 'whatsapp.number_linked', actorId: student.user.id });
    expect(linked).toMatchObject({ resourceType: 'user', resourceId: student.user.id });
    const sent = await db.collection('audit_logs').findOne({ action: 'whatsapp.message_sent', 'meta.studentId': student.user.id });
    expect(sent).not.toBeNull();
    expect(JSON.stringify(await db.collection('audit_logs').find({ action: /^whatsapp\./ }).toArray())).not.toContain(from);
  });

  it('refuses a wrong or expired code, and a student-only route to others', async () => {
    const student = await t.signedIn(['student']);
    const from = fakeCameroonNumber();

    const wrongId = messageId();
    await deliver(messageEvent({ from, text: 'LINK 000000', id: wrongId })).expect(200);
    await processed(wrongId);
    expect(sendsTo(from).at(-1)!.body.Body).toMatch(/not valid or has expired/);

    // An expired code that the TTL monitor hasn't removed yet.
    const code = '424242';
    const key = linkCodeKey(process.env.DATA_ENCRYPTION_KEY!);
    await t.app.get(LinkCodesRepository).replace(student.user.id, hashLinkCode(key, code), new Date(Date.now() - 1000));
    const expiredId = messageId();
    await deliver(messageEvent({ from, text: `LINK ${code}`, id: expiredId })).expect(200);
    await processed(expiredId);
    expect(sendsTo(from).at(-1)!.body.Body).toMatch(/not valid or has expired/);
    expect((await db.collection('users').findOne({ email: student.email }))!.whatsappWaId).toBeUndefined();

    const staff = await t.signedIn(['admin']);
    await t.http.post('/api/v1/me/whatsapp/link-code').set(staff.auth).expect(403);
    await t.http.post('/api/v1/me/whatsapp/link-code').expect(401);
  });

  it('moves media into the documents bucket under unique keys, and refuses other types', async () => {
    const from = fakeCameroonNumber();
    const ids = [messageId(), messageId()];
    for (const id of ids) {
      await deliver(
        messageEvent({ from, text: 'my card', id, media: { base64: TINY_PNG.toString('base64'), mimeType: 'image/png' } }),
      ).expect(200);
    }
    const rows = await db.collection('whatsapp_messages').find({ waMessageId: { $in: ids } }).toArray();
    expect(rows).toHaveLength(2);
    const keys = rows.map((row) => row.media.objectKey as string);
    keys.forEach((key) => objectKeys.add(key));
    expect(new Set(keys).size).toBe(2);
    for (const row of rows) {
      expect(row.media).toMatchObject({ status: 'stored', contentType: 'image/png', size: TINY_PNG.length });
      expect(row.media.objectKey).toMatch(/^whatsapp\/[0-9a-f-]{36}$/);
    }
    const disk = t.app.get(Storage).disk(DOCUMENTS_DISK);
    const saved = await disk.get(keys[0]);
    const chunks: Buffer[] = [];
    for await (const chunk of saved.body) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(TINY_PNG)).toBe(true);

    const voiceId = messageId();
    await deliver(
      messageEvent({ from, id: voiceId, media: { base64: Buffer.from('OggS\0\0\0\0').toString('base64'), mimeType: 'audio/ogg' } }),
    ).expect(200);
    const [voice] = await stored(voiceId);
    expect(voice.media).toMatchObject({ status: 'rejected', rejectedReason: 'This file type is not accepted' });
    expect(voice.media.objectKey).toBeUndefined();
  });
});
