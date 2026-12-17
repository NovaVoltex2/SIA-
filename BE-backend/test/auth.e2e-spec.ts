import { PasswordHasher } from '@nestjs/authentication';
import { getConnectionToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp, createLogger } from '../src/app.setup.js';
import { UsersRepository } from '../src/users/users.repository.js';
import type { Role } from '../src/users/user.types.js';

const PASSWORD = 'correct horse battery';

describe('Authentication and accounts (e2e)', () => {
  let app: NestExpressApplication;
  let http: ReturnType<typeof request>;
  let seq = 0;

  /** A unique email per call, so tests don't depend on each other's accounts. */
  const uniqueEmail = (prefix: string) => `${prefix}.${Date.now()}.${seq++}@example.edu`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      // The default hash cost (~0.3 s, 128 MiB) would make the suite slow.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      // Rate limits are checked in app.e2e-spec.ts; here they'd trip on the number of sign-ins.
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: async () => ({
          totalHits: 1,
          timeToExpire: 60,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      })
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: createLogger('test'),
    });
    configureApp(app);
    await app.init();
    await app.get<Connection>(getConnectionToken()).collection('users').deleteMany({});
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
  });

  /** Creates an account directly (no policy), then signs it in through the real route. */
  async function seed(roles: Role[]) {
    const email = uniqueEmail(roles[0]);
    const passwordHash = await app.get(PasswordHasher).hash(PASSWORD);
    const user = await app.get(UsersRepository).create({
      email,
      passwordHash,
      displayName: `Test ${roles.join('+')}`,
      roles,
    });
    const res = await http.post('/api/v1/auth/sign-in').send({ email, password: PASSWORD }).expect(200);
    return { user, email, accessToken: res.body.accessToken as string, refreshToken: res.body.refreshToken as string };
  }

  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  describe('student registration', () => {
    it('creates a student account and signs it in', async () => {
      const email = uniqueEmail('Student');
      const res = await http
        .post('/api/v1/auth/register')
        .send({
          email: `  ${email.toUpperCase()} `,
          password: PASSWORD,
          displayName: 'Ama Student',
          institution: 'University of Buea',
          matricule: 'CT26P999',
        })
        .expect(201);

      expect(res.body.user).toMatchObject({
        email: email.toLowerCase(),
        roles: ['student'],
        status: 'active',
        student: { institution: 'University of Buea', matricule: 'CT26P999' },
      });
      expect(res.body.user).not.toHaveProperty('passwordHash');
      expect(res.body).toMatchObject({
        accessToken: expect.any(String),
        refreshToken: expect.any(String),
        expiresIn: expect.any(Number),
      });

      const me = await http.get('/api/v1/auth/me').set(bearer(res.body.accessToken)).expect(200);
      expect(me.body.id).toBe(res.body.user.id);
    });

    it('refuses a second account with the same email (409)', async () => {
      const body = {
        email: uniqueEmail('dup'),
        password: PASSWORD,
        displayName: 'First',
        institution: 'University of Buea',
      };
      await http.post('/api/v1/auth/register').send(body).expect(201);
      const res = await http
        .post('/api/v1/auth/register')
        .send({ ...body, email: body.email.toUpperCase() })
        .expect(409);
      expect(res.body.message).toBe('An account with this email already exists');
    });

    it('rejects a short password, a bad email and unknown fields (400)', async () => {
      const valid = {
        email: uniqueEmail('v'),
        password: PASSWORD,
        displayName: 'Valid Name',
        institution: 'University of Buea',
      };
      const short = await http.post('/api/v1/auth/register').send({ ...valid, password: 'short' }).expect(400);
      expect(short.body.message).toEqual(expect.arrayContaining([expect.stringContaining('password')]));
      await http.post('/api/v1/auth/register').send({ ...valid, email: 'not-an-email' }).expect(400);
      // A student can't make themselves an admin.
      await http.post('/api/v1/auth/register').send({ ...valid, roles: ['admin'] }).expect(400);
    });
  });

  describe('sign-in', () => {
    it('answers a wrong password and an unknown email identically (401)', async () => {
      const { email } = await seed(['student']);
      const wrong = await http.post('/api/v1/auth/sign-in').send({ email, password: 'wrong password!' }).expect(401);
      const unknown = await http
        .post('/api/v1/auth/sign-in')
        .send({ email: uniqueEmail('nobody'), password: PASSWORD })
        .expect(401);
      expect(wrong.body.message).toBe('Invalid email or password');
      expect(unknown.body.message).toBe(wrong.body.message);
    });

    it('returns the user without the password hash', async () => {
      const { email } = await seed(['provider']);
      const res = await http.post('/api/v1/auth/sign-in').send({ email, password: PASSWORD }).expect(200);
      expect(res.body.user.roles).toEqual(['provider']);
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    });
  });

  describe('access tokens', () => {
    it('protects routes by default (401 with a Bearer challenge)', async () => {
      const res = await http.get('/api/v1/auth/me').expect(401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(res.body).toMatchObject({ statusCode: 401, requestId: expect.any(String) });
    });

    it('rejects a forged token (401)', async () => {
      await http.get('/api/v1/auth/me').set(bearer('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.x')).expect(401);
    });
  });

  describe('refresh tokens', () => {
    it('rotates: each refresh token works once and returns a new pair', async () => {
      const { refreshToken } = await seed(['student']);
      const res = await http.post('/api/v1/auth/refresh').send({ refreshToken }).expect(200);
      expect(res.body.refreshToken).not.toBe(refreshToken);
      await http.get('/api/v1/auth/me').set(bearer(res.body.accessToken)).expect(200);
    });

    it('treats a reused refresh token as theft: the whole sign-in is revoked', async () => {
      const { refreshToken: stolen } = await seed(['student']);
      const legit = await http.post('/api/v1/auth/refresh').send({ refreshToken: stolen }).expect(200);

      // The thief replays the old token...
      await http.post('/api/v1/auth/refresh').send({ refreshToken: stolen }).expect(401);
      // ...and the legitimate holder's newer token stops working too.
      await http.post('/api/v1/auth/refresh').send({ refreshToken: legit.body.refreshToken }).expect(401);
    });

    it('signs one device out', async () => {
      const { refreshToken } = await seed(['student']);
      await http.post('/api/v1/auth/sign-out').send({ refreshToken }).expect(204);
      await http.post('/api/v1/auth/refresh').send({ refreshToken }).expect(401);
      // Unknown tokens get the same answer.
      await http.post('/api/v1/auth/sign-out').send({ refreshToken: 'unknown-token' }).expect(204);
    });
  });

  describe('account administration', () => {
    it('is closed to students and providers (403)', async () => {
      const student = await seed(['student']);
      const provider = await seed(['provider']);
      await http.get('/api/v1/admin/users').set(bearer(student.accessToken)).expect(403);
      await http.get('/api/v1/admin/users').set(bearer(provider.accessToken)).expect(403);
    });

    it('lets an admin create staff accounts, but not admins', async () => {
      const admin = await seed(['admin']);
      const staff = await http
        .post('/api/v1/admin/users')
        .set(bearer(admin.accessToken))
        .send({
          email: uniqueEmail('counsellor'),
          password: PASSWORD,
          displayName: 'Counselling Unit',
          roles: ['provider'],
          providerId: 'counselling-unit',
        })
        .expect(201);
      expect(staff.body).toMatchObject({ roles: ['provider'], providerId: 'counselling-unit' });

      await http
        .post('/api/v1/admin/users')
        .set(bearer(admin.accessToken))
        .send({ email: uniqueEmail('x'), password: PASSWORD, displayName: 'Would-be Admin', roles: ['admin'] })
        .expect(403);
    });

    it('refuses to create a student through the admin route (400)', async () => {
      const admin = await seed(['admin']);
      await http
        .post('/api/v1/admin/users')
        .set(bearer(admin.accessToken))
        .send({ email: uniqueEmail('s'), password: PASSWORD, displayName: 'Student', roles: ['student'] })
        .expect(400);
    });

    it('lets a super_admin create an admin', async () => {
      const superAdmin = await seed(['super_admin']);
      await http
        .post('/api/v1/admin/users')
        .set(bearer(superAdmin.accessToken))
        .send({ email: uniqueEmail('admin'), password: PASSWORD, displayName: 'New Admin', roles: ['admin'] })
        .expect(201);
    });

    it('lists accounts page by page, without password hashes', async () => {
      const admin = await seed(['admin']);
      await seed(['provider']);
      await seed(['provider']);
      const first = await http.get('/api/v1/admin/users?limit=1&role=provider').set(bearer(admin.accessToken)).expect(200);
      expect(first.body.items).toHaveLength(1);
      expect(first.body.nextCursor).toEqual(expect.any(String));
      const second = await http
        .get(`/api/v1/admin/users?limit=1&role=provider&cursor=${first.body.nextCursor}`)
        .set(bearer(admin.accessToken))
        .expect(200);
      expect(second.body.items[0].id).not.toBe(first.body.items[0].id);
      expect(JSON.stringify([first.body, second.body])).not.toContain('passwordHash');
    });

    it('forbids changing your own account, and an admin changing another admin', async () => {
      const admin = await seed(['admin']);
      const otherAdmin = await seed(['admin']);
      await http
        .patch(`/api/v1/admin/users/${admin.user.id}`)
        .set(bearer(admin.accessToken))
        .send({ roles: ['super_admin'] })
        .expect(403);
      await http
        .patch(`/api/v1/admin/users/${otherAdmin.user.id}`)
        .set(bearer(admin.accessToken))
        .send({ status: 'disabled' })
        .expect(403);
    });

    it('stops promoting a staff member to admin unless super_admin', async () => {
      const admin = await seed(['admin']);
      const provider = await seed(['provider']);
      await http
        .patch(`/api/v1/admin/users/${provider.user.id}`)
        .set(bearer(admin.accessToken))
        .send({ roles: ['admin'] })
        .expect(403);
      const ok = await http
        .patch(`/api/v1/admin/users/${provider.user.id}`)
        .set(bearer(admin.accessToken))
        .send({ roles: ['provider', 'rights_officer'] })
        .expect(200);
      expect(ok.body.roles).toEqual(['provider', 'rights_officer']);
    });

    it('applies a role change on the next request (roles are not read from the token)', async () => {
      const target = await seed(['provider']);
      await http.get('/api/v1/admin/users').set(bearer(target.accessToken)).expect(403);

      const superAdmin = await seed(['super_admin']);
      await http
        .patch(`/api/v1/admin/users/${target.user.id}`)
        .set(bearer(superAdmin.accessToken))
        .send({ roles: ['admin'] })
        .expect(200);
      // Same access token, new role.
      await http.get('/api/v1/admin/users').set(bearer(target.accessToken)).expect(200);
    });

    it('disabling an account signs it out everywhere at once', async () => {
      const admin = await seed(['admin']);
      const target = await seed(['provider']);

      await http
        .patch(`/api/v1/admin/users/${target.user.id}`)
        .set(bearer(admin.accessToken))
        .send({ status: 'disabled' })
        .expect(200);

      await http.get('/api/v1/auth/me').set(bearer(target.accessToken)).expect(401);
      await http.post('/api/v1/auth/refresh').send({ refreshToken: target.refreshToken }).expect(401);
      await http.post('/api/v1/auth/sign-in').send({ email: target.email, password: PASSWORD }).expect(401);
    });

    it('answers 404 for an unknown id and 400 for a malformed one', async () => {
      const admin = await seed(['admin']);
      await http.get('/api/v1/admin/users/0123456789abcdef01234567').set(bearer(admin.accessToken)).expect(404);
      await http.get('/api/v1/admin/users/not-an-id').set(bearer(admin.accessToken)).expect(400);
    });
  });
});
