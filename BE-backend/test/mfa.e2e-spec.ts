import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AuditService } from '../src/audit/audit.service.js';
import { createTestApp, TEST_PASSWORD, type SignedInUser, type TestApp } from './support/test-app.js';
import { totp } from './support/totp.js';

// Before AppModule is imported (it reads the environment then): enforced, as in production.
vi.hoisted(() => {
  process.env.MFA_REQUIRED = 'true';
});

describe('Two-step login for staff (e2e)', () => {
  let t: TestApp;
  let db: Connection;

  beforeAll(async () => {
    t = await createTestApp();
    db = t.app.get<Connection>(getConnectionToken());
  });
  afterAll(async () => {
    await t.app.close();
    delete process.env.MFA_REQUIRED;
  });

  const signIn = (email: string, extra: object = {}) =>
    t.http.post('/api/v1/auth/sign-in').send({ email, password: TEST_PASSWORD, ...extra });
  const bearer = (accessToken: string) => ({ authorization: `Bearer ${accessToken}` });

  /** Sets two-step login up with the previous step's code, so the current one is still unused. */
  async function setUp(account: SignedInUser) {
    // Not across a 30-second boundary: the previous step's code would be two steps old by then.
    const left = 30_000 - (Date.now() % 30_000);
    if (left < 3000) await new Promise((resolve) => setTimeout(resolve, left));
    const enrolled = await t.http
      .post('/api/v1/auth/mfa/enroll')
      .set(account.auth)
      .send({ password: TEST_PASSWORD })
      .expect(200);
    const secret: string = enrolled.body.secret;
    const confirmed = await t.http
      .post('/api/v1/auth/mfa/confirm')
      .set(account.auth)
      .send({ code: totp(secret, -1) })
      .expect(200);
    return { secret, uri: enrolled.body.uri as string, recoveryCodes: confirmed.body.recoveryCodes as string[] };
  }

  it('keeps an admin out until they set it up, then asks for a code at every sign-in', async () => {
    const admin = await t.signedIn(['admin']);
    const refused = await t.http.get('/api/v1/admin/users').set(admin.auth).expect(403);
    expect(refused.body.error).toBe('mfa_setup_required');
    await t.http.get('/api/v1/auth/me').set(admin.auth).expect(200);
    const before = await t.http.get('/api/v1/auth/mfa').set(admin.auth).expect(200);
    expect(before.body).toEqual({ enabled: false, required: true, recoveryCodesLeft: 0 });

    const { secret, uri, recoveryCodes } = await setUp(admin);
    expect(uri).toMatch(/^otpauth:\/\/totp\/SIA:/);
    expect(recoveryCodes).toHaveLength(10);
    // Sessions from before are over: no second factor, and no refresh.
    await t.http.get('/api/v1/admin/users').set(admin.auth).expect(403);
    await t.http.post('/api/v1/auth/refresh').send({ refreshToken: admin.refreshToken }).expect(401);

    const asked = await signIn(admin.email).expect(401);
    expect(asked.body.error).toBe('mfa_required');
    expect(asked.body).not.toHaveProperty('accessToken');
    // A wrong password says nothing about the second factor.
    const wrong = await signIn(admin.email, { password: 'not the password' }).expect(401);
    expect(wrong.body.message).toBe('Invalid email or password');

    const code = totp(secret);
    const session = await signIn(admin.email, { code }).expect(200);
    await t.http.get('/api/v1/admin/users').set(bearer(session.body.accessToken)).expect(200);
    // The same code doesn't work twice.
    await signIn(admin.email, { code }).expect(401);
    // Refreshed tokens keep the second factor.
    const refreshed = await t.http
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.body.refreshToken })
      .expect(200);
    await t.http.get('/api/v1/admin/users').set(bearer(refreshed.body.accessToken)).expect(200);
    // Required for this role, so it can't be turned off.
    await t.http
      .post('/api/v1/auth/mfa/disable')
      .set(bearer(refreshed.body.accessToken))
      .send({ password: TEST_PASSWORD })
      .expect(403);

    // At rest: no readable secret or recovery code.
    const stored = JSON.stringify([
      await db.collection('auth_mfa_totp').findOne({ _id: admin.user.id as never }),
      await db.collection('auth_mfa_recovery_codes').findOne({ _id: admin.user.id as never }),
    ]);
    expect(stored).toContain('v1.');
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain(recoveryCodes[0]);

    await t.app.get(AuditService).flush();
    const actions = await db.collection('audit_logs').distinct('action', { actorId: admin.user.id });
    expect(actions).toEqual(expect.arrayContaining(['auth.mfa_enabled', 'auth.mfa_verified', 'auth.mfa_failed']));
  });

  it('takes each recovery code once, and new ones only from a second-factor session', async () => {
    const officer = await t.signedIn(['rights_officer']);
    const { recoveryCodes } = await setUp(officer);
    const [recoveryCode, unused] = recoveryCodes;
    const session = await signIn(officer.email, { recoveryCode }).expect(200);
    await signIn(officer.email, { recoveryCode }).expect(401);
    await signIn(officer.email, { recoveryCode: unused, code: '123456' }).expect(400);

    const auth = bearer(session.body.accessToken);
    const status = await t.http.get('/api/v1/auth/mfa').set(auth).expect(200);
    expect(status.body).toEqual({ enabled: true, required: true, recoveryCodesLeft: 9 });
    // The access token from before two-step login was on can't mint codes.
    const old = await t.http.post('/api/v1/auth/mfa/recovery-codes').set(officer.auth).send({}).expect(401);
    expect(old.body.error).toBe('mfa_required');
    const renewed = await t.http.post('/api/v1/auth/mfa/recovery-codes').set(auth).send({}).expect(200);
    await signIn(officer.email, { recoveryCode: unused }).expect(401);
    await signIn(officer.email, { recoveryCode: renewed.body.recoveryCodes[0] }).expect(200);
  });

  it('needs the password to start, a right code to finish, and enroll never replaces an active one', async () => {
    const officer = await t.signedIn(['rights_officer']);
    await t.http.post('/api/v1/auth/mfa/enroll').set(officer.auth).send({ password: 'wrong password' }).expect(403);
    await t.http.post('/api/v1/auth/mfa/confirm').set(officer.auth).send({ code: '123456' }).expect(400);
    // Started but not confirmed: the password alone still signs in.
    await t.http.post('/api/v1/auth/mfa/enroll').set(officer.auth).send({ password: TEST_PASSWORD }).expect(200);
    await signIn(officer.email).expect(200);
    await setUp(officer);
    await t.http.post('/api/v1/auth/mfa/enroll').set(officer.auth).send({ password: TEST_PASSWORD }).expect(409);
  });

  it('replaces the authenticator, keeping the old one until the new one is confirmed', async () => {
    const officer = await t.signedIn(['rights_officer']);
    const { recoveryCodes } = await setUp(officer);
    const session = await signIn(officer.email, { recoveryCode: recoveryCodes[0] }).expect(200);
    const auth = bearer(session.body.accessToken);
    const staged = await t.http.post('/api/v1/auth/mfa/replace').set(auth).send({ password: TEST_PASSWORD }).expect(200);
    await signIn(officer.email, { recoveryCode: recoveryCodes[1] }).expect(200);
    await t.http.post('/api/v1/auth/mfa/confirm').set(auth).send({ code: totp(staged.body.secret) }).expect(200);
    await signIn(officer.email, { recoveryCode: recoveryCodes[2] }).expect(401);
    await signIn(officer.email, { code: totp(staged.body.secret, 1) }).expect(200);
  });

  it('locks after five wrong codes, even for the right one', async () => {
    const officer = await t.signedIn(['rights_officer']);
    const { secret, recoveryCodes } = await setUp(officer);
    for (let i = 0; i < 5; i++) await signIn(officer.email, { recoveryCode: 'AAAAA-AAAAA' }).expect(401);
    await signIn(officer.email, { code: totp(secret) }).expect(401);
    await signIn(officer.email, { recoveryCode: recoveryCodes[0] }).expect(401);
  });

  it('is optional for provider staff and closed to students', async () => {
    const provider = await t.signedIn(['provider']);
    const status = await t.http.get('/api/v1/auth/mfa').set(provider.auth).expect(200);
    expect(status.body.required).toBe(false);
    const { recoveryCodes } = await setUp(provider);
    const session = await signIn(provider.email, { recoveryCode: recoveryCodes[0] }).expect(200);
    await t.http
      .post('/api/v1/auth/mfa/disable')
      .set(bearer(session.body.accessToken))
      .send({ password: TEST_PASSWORD })
      .expect(204);
    await signIn(provider.email).expect(200);

    const student = await t.signedIn(['student'], { student: { institution: 'UB' } });
    await t.http.get('/api/v1/auth/mfa').set(student.auth).expect(403);
    await t.http.get('/api/v1/requests').set(student.auth).expect(200);
  });

  it('lets an admin reset a colleague, but not another admin or themselves', async () => {
    const admin = await t.signedIn(['admin']);
    const officer = await t.signedIn(['rights_officer']);
    const { recoveryCodes } = await setUp(officer);
    const officerSession = await signIn(officer.email, { recoveryCode: recoveryCodes[0] }).expect(200);
    const reset = (id: string, auth: { authorization: string }) => t.http.delete(`/api/v1/admin/users/${id}/mfa`).set(auth);
    // The admin needs their own second factor first.
    await reset(officer.user.id, admin.auth).expect(403);
    const own = await setUp(admin);
    const auth = bearer((await signIn(admin.email, { recoveryCode: own.recoveryCodes[0] }).expect(200)).body.accessToken);

    await reset(officer.user.id, auth).expect(204);
    await t.http.post('/api/v1/auth/refresh').send({ refreshToken: officerSession.body.refreshToken }).expect(401);
    await signIn(officer.email).expect(200);
    await reset(admin.user.id, auth).expect(403);
    await reset((await t.signedIn(['super_admin'])).user.id, auth).expect(403);
    await reset('0123456789abcdef01234567', auth).expect(404);

    await t.app.get(AuditService).flush();
    expect(
      await db.collection('audit_logs').findOne({ action: 'user.mfa_reset', resourceId: officer.user.id, outcome: 'success' }),
    ).toMatchObject({ actorId: admin.user.id });
  });
});
