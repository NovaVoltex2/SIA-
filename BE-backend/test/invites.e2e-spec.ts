import { getConnectionToken } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import { AuditService } from '../src/audit/audit.service.js';
import { ProvidersRepository } from '../src/network/providers.repository.js';
import { createTestApp, type SignedInUser, type TestApp } from './support/test-app.js';

// Invites build their link from WEB_APP_URL; set before the app (and its config) loads.
vi.hoisted(() => {
  process.env.WEB_APP_URL = 'http://localhost:5173';
});

const MAILPIT = process.env.MAILPIT_API_URL ?? 'http://127.0.0.1:8025/api/v1';
const NEW_PASSWORD = 'a brand new passphrase';

interface MailpitSummary {
  ID: string;
  Created: string;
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

/** Waits for the `count`-th invite email to this address and reads the token from its link. */
async function tokenFromMail(address: string, count = 1): Promise<string> {
  const messages = await eventually(async () => {
    const found = await mailsTo(address);
    return found.length >= count ? found : null;
  });
  const newest = [...messages].sort((a, b) => b.Created.localeCompare(a.Created))[0];
  const message = (await (await fetch(`${MAILPIT}/message/${newest.ID}`)).json()) as { Text: string };
  const match = /\/invite\/accept\?token=([0-9a-f]{24}\.[A-Za-z0-9_-]{43})/.exec(message.Text);
  if (!match) throw new Error('No invite link in the email');
  return match[1];
}

/**
 * Staff invites end to end: invite → email in Mailpit → accept → sign in. Needs MongoDB and
 * Mailpit. Every invitee address is unique.
 */
describe('Staff invites (e2e)', () => {
  let t: TestApp;
  let db: Connection;
  let admin: SignedInUser;
  let superAdmin: SignedInUser;
  let providerId: string;

  beforeAll(async () => {
    t = await createTestApp();
    db = t.app.get<Connection>(getConnectionToken());
    admin = await t.signedIn(['admin']);
    superAdmin = await t.signedIn(['super_admin']);
    providerId = (
      await t.app.get(ProvidersRepository).create({
        name: 'Invites Test Counselling Service',
        type: 'counselling',
        categories: [],
        locations: [],
        contact: { email: 'c@example.edu' },
        acceptingReferrals: true,
        verification: { status: 'verified', by: 'test', at: new Date() },
      })
    ).id;
  });

  afterAll(async () => {
    await t.app.close();
  });

  async function invite(by: SignedInUser, body: Record<string, unknown>, status = 201) {
    return t.http.post('/api/v1/admin/invites').set(by.auth).send(body).expect(status);
  }

  const accept = (token: string, status: number, password = NEW_PASSWORD) =>
    t.http.post('/api/v1/invites/accept').send({ token, name: 'Invited Person', password }).expect(status);

  it('invites by email, accepts once, and the new account signs in with its role', async () => {
    const email = t.uniqueEmail('officer.invite');
    const created = await invite(admin, { email: email.toUpperCase(), roles: ['rights_officer'] });
    expect(created.body).toMatchObject({ email, roles: ['rights_officer'], status: 'pending', invitedBy: admin.user.id });
    expect(JSON.stringify(created.body)).not.toMatch(/token/i);

    const listed = await t.http.get('/api/v1/admin/invites?limit=100').set(admin.auth).expect(200);
    const row = listed.body.items.find((item: { id: string }) => item.id === created.body.id);
    expect(row).toBeDefined();
    expect(JSON.stringify(listed.body)).not.toMatch(/token|hash/i);
    const raw = await db.collection('user_invites').findOne({ _id: new Types.ObjectId(created.body.id as string) });
    expect(raw?.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const token = await tokenFromMail(email);
    expect(JSON.stringify(raw)).not.toContain(token.split('.')[1]);

    const accepted = await accept(token, 201);
    expect(accepted.body.user).toMatchObject({ email, displayName: 'Invited Person', roles: ['rights_officer'] });
    expect(accepted.body.user.passwordHash).toBeUndefined();

    const signIn = await t.http.post('/api/v1/auth/sign-in').send({ email, password: NEW_PASSWORD }).expect(200);
    expect(signIn.body.user.roles).toEqual(['rights_officer']);

    // Single use, and gone from the pending list.
    await accept(token, 400);
    const after = await t.http.get('/api/v1/admin/invites?limit=100').set(admin.auth).expect(200);
    expect(after.body.items.some((item: { id: string }) => item.id === created.body.id)).toBe(false);

    await t.app.get(AuditService).flush();
    const actions = await db
      .collection('audit_logs')
      .find({ resourceType: 'user_invite', resourceId: created.body.id })
      .map((entry) => entry.action as string)
      .toArray();
    expect(actions).toEqual(expect.arrayContaining(['invite.created', 'invite.accepted']));
  });

  it('refuses an expired link with 410', async () => {
    const email = t.uniqueEmail('expired.invite');
    const created = await invite(admin, { email, roles: ['rights_officer'] });
    const token = await tokenFromMail(email);
    await db
      .collection('user_invites')
      .updateOne({ _id: new Types.ObjectId(created.body.id as string) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await accept(token, 410);
    await accept(token, 410);
    await t.http.post('/api/v1/auth/sign-in').send({ email, password: NEW_PASSWORD }).expect(401);
  });

  it('refuses a revoked link with 400', async () => {
    const email = t.uniqueEmail('revoked.invite');
    const created = await invite(admin, { email, roles: ['rights_officer'] });
    const token = await tokenFromMail(email);
    await t.http.delete(`/api/v1/admin/invites/${created.body.id}`).set(admin.auth).expect(204);
    await t.http.delete(`/api/v1/admin/invites/${created.body.id}`).set(admin.auth).expect(409);
    await accept(token, 400);
    // The email is free for a new invite.
    await invite(admin, { email, roles: ['rights_officer'] });
  });

  it('resending invalidates the old link', async () => {
    const email = t.uniqueEmail('resent.invite');
    const created = await invite(admin, { email, roles: ['rights_officer'] });
    const first = await tokenFromMail(email, 1);
    const resent = await t.http.post(`/api/v1/admin/invites/${created.body.id}/resend`).set(admin.auth).expect(200);
    expect(resent.body.resentAt).toBeDefined();
    const second = await tokenFromMail(email, 2);
    expect(second).not.toBe(first);
    await accept(first, 400);
    await accept(second, 201);
    await t.http.post(`/api/v1/admin/invites/${created.body.id}/resend`).set(admin.auth).expect(409);
  });

  it('creates provider staff linked to their provider, and requires the providerId (400)', async () => {
    await invite(admin, { email: t.uniqueEmail('noprovider.invite'), roles: ['provider'] }, 400);
    const email = t.uniqueEmail('provider.invite');
    await invite(admin, { email, roles: ['provider'], providerId });
    const accepted = await accept(await tokenFromMail(email), 201);
    expect(accepted.body.user).toMatchObject({ roles: ['provider'], providerId });
  });

  it('follows the grant rules: non-admins 403, admin roles need a super admin', async () => {
    const officer = await t.signedIn(['rights_officer']);
    const student = await t.signedIn(['student']);
    await invite(officer, { email: t.uniqueEmail('x'), roles: ['rights_officer'] }, 403);
    await invite(student, { email: t.uniqueEmail('x'), roles: ['rights_officer'] }, 403);
    await t.http.get('/api/v1/admin/invites').set(officer.auth).expect(403);
    await invite(admin, { email: t.uniqueEmail('admin.invite'), roles: ['admin'] }, 403);

    const adminInvite = await invite(superAdmin, { email: t.uniqueEmail('admin.invite'), roles: ['admin'] });
    // An admin can't revoke or resend an invite for an admin account either.
    await t.http.delete(`/api/v1/admin/invites/${adminInvite.body.id}`).set(admin.auth).expect(403);
    await t.http.post(`/api/v1/admin/invites/${adminInvite.body.id}/resend`).set(admin.auth).expect(403);
    await t.http.delete(`/api/v1/admin/invites/${adminInvite.body.id}`).set(superAdmin.auth).expect(204);
  });

  it('refuses emails that already have an account or a pending invite (409)', async () => {
    const existing = await t.signedIn(['student']);
    await invite(admin, { email: existing.email, roles: ['rights_officer'] }, 409);
    const email = t.uniqueEmail('twice.invite');
    await invite(admin, { email, roles: ['rights_officer'] });
    await invite(admin, { email, roles: ['rights_officer'] }, 409);
  });

  it('checks the token shape and the password rules without spending the invite', async () => {
    await accept('not-a-token', 400);
    await accept(`${new Types.ObjectId().toString()}.${'a'.repeat(43)}`, 400);
    const email = t.uniqueEmail('weak.invite');
    await invite(admin, { email, roles: ['rights_officer'] });
    const token = await tokenFromMail(email);
    await accept(token, 400, 'short');
    await accept(token, 201);
  });
});
