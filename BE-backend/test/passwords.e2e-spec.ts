import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AuditService } from '../src/audit/audit.service.js';
import { UsersRepository } from '../src/users/users.repository.js';
import { createTestApp, TEST_PASSWORD, type TestApp } from './support/test-app.js';

// Reset links point at WEB_APP_URL; set before the app (and its config) loads.
vi.hoisted(() => {
  process.env.WEB_APP_URL = 'http://localhost:5173';
});

const MAILPIT = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025/api/v1';
const NEW_PASSWORD = 'a brand new passphrase';
const institution = 'Password Test University';

interface Mail {
  ID: string;
  Subject: string;
}

async function mailsTo(address: string, subject: RegExp): Promise<Mail[]> {
  const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${address}"`)}`);
  if (!res.ok) throw new Error(`Mailpit search answered ${res.status}`);
  return ((await res.json()) as { messages: Mail[] }).messages.filter((mail) => subject.test(mail.Subject));
}

/** Forgotten and changed passwords, with the emails read from Mailpit. */
describe('Passwords (e2e)', () => {
  let t: TestApp;
  let db: Connection;

  beforeAll(async () => {
    t = await createTestApp();
    db = t.app.get<Connection>(getConnectionToken());
  });
  afterAll(() => t.app.close());

  const student = () => t.signedIn(['student'], { student: { institution } });
  const signIn = (email: string, password: string) => t.http.post('/api/v1/auth/sign-in').send({ email, password });
  const forgot = (email: string) => t.http.post('/api/v1/auth/password/forgot').send({ email }).expect(204);
  const reset = (token: string, password = NEW_PASSWORD) =>
    t.http.post('/api/v1/auth/password/reset').send({ token, password });

  /** The tokens of the `count` reset emails sent to this address. */
  async function resetTokens(address: string, count = 1): Promise<string[]> {
    const mails = await vi.waitFor(
      async () => {
        const found = await mailsTo(address, /^Reset your SIA password/);
        expect(found.length).toBeGreaterThanOrEqual(count);
        return found;
      },
      { timeout: 10_000, interval: 200 },
    );
    return Promise.all(
      mails.map(async (mail) => {
        const { Text } = (await (await fetch(`${MAILPIT}/message/${mail.ID}`)).json()) as { Text: string };
        return /http:\/\/localhost:5173\/reset-password\?token=([\w-]+)/.exec(Text)![1];
      }),
    );
  }

  it('resets a forgotten password with a single-use link, and signs every device out', async () => {
    const user = await student();
    await forgot(` ${user.email.toUpperCase()} `);
    const [token] = await resetTokens(user.email);
    // Only a hash at rest.
    expect(JSON.stringify(await db.collection('auth_email_tokens').find({ userId: user.user.id }).toArray())).not.toContain(token);

    await reset(token, 'short').expect(400);
    await reset(token).expect(204);
    await reset(token, 'another passphrase').expect(400);
    await signIn(user.email, TEST_PASSWORD).expect(401);
    await signIn(user.email, NEW_PASSWORD).expect(200);
    await t.http.post('/api/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(401);

    await vi.waitFor(async () => expect(await mailsTo(user.email, /^Your SIA password was changed/)).toHaveLength(1), 10_000);
    await t.app.get(AuditService).flush();
    const actions = await db.collection('audit_logs').distinct('action', { resourceId: user.user.id });
    expect(actions).toEqual(expect.arrayContaining(['auth.password_reset_requested', 'auth.password_reset']));
  });

  it('answers unknown and disabled accounts alike, and sends them nothing', async () => {
    const disabled = await student();
    await t.app.get(UsersRepository).update(disabled.user.id, { status: 'disabled' });
    const unknown = t.uniqueEmail('nobody');
    await forgot(unknown);
    await forgot(disabled.email);
    // A later request's email proves the earlier ones were handled.
    const known = await student();
    await forgot(known.email);
    await resetTokens(known.email);
    expect(await mailsTo(unknown, /./)).toHaveLength(0);
    expect(await mailsTo(disabled.email, /./)).toHaveLength(0);
  });

  it('voids links once the account is disabled or the password changes another way', async () => {
    const user = await student();
    await forgot(user.email);
    const [token] = await resetTokens(user.email);
    await t.http
      .post('/api/v1/auth/password/change')
      .set(user.auth)
      .send({ currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD })
      .expect(204);
    await reset(token, 'the thief passphrase').expect(400);

    const leaving = await student();
    await forgot(leaving.email);
    const [link] = await resetTokens(leaving.email);
    await t.app.get(UsersRepository).update(leaving.user.id, { status: 'disabled' });
    await reset(link).expect(400);
    await reset('not-a-token').expect(400);
  });

  it('stops emailing after three working links; all three work until one is used', async () => {
    const user = await student();
    for (let sent = 1; sent <= 3; sent++) {
      await forgot(user.email);
      await resetTokens(user.email, sent);
    }
    await forgot(user.email);
    await vi.waitFor(async () => {
      expect(await db.collection('auth_email_tokens').countDocuments({ userId: user.user.id })).toBe(4);
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const tokens = await resetTokens(user.email, 3);
    expect(tokens).toHaveLength(3);
    await reset(tokens[1]).expect(204);
    await reset(tokens[0], 'another passphrase').expect(400);
  });

  it('changes a password: needs the current one, a different new one, and signs out everywhere', async () => {
    const user = await student();
    const change = (currentPassword: string, newPassword: string) =>
      t.http.post('/api/v1/auth/password/change').set(user.auth).send({ currentPassword, newPassword });
    await change('not my password', NEW_PASSWORD).expect(403);
    await change(TEST_PASSWORD, TEST_PASSWORD).expect(400);
    await change(TEST_PASSWORD, 'short').expect(400);
    await signIn(user.email, TEST_PASSWORD).expect(200);
    await change(TEST_PASSWORD, NEW_PASSWORD).expect(204);
    await t.http.post('/api/v1/auth/refresh').send({ refreshToken: user.refreshToken }).expect(401);
    await signIn(user.email, TEST_PASSWORD).expect(401);
    await signIn(user.email, NEW_PASSWORD).expect(200);
    await t.app.get(AuditService).flush();
    expect(await db.collection('audit_logs').findOne({ action: 'auth.password_changed', actorId: user.user.id })).not.toBeNull();
  });
});
