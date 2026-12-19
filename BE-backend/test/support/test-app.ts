import { PasswordHasher } from '@nestjs/authentication';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp, createLogger } from '../../src/app.setup.js';
import { UsersRepository } from '../../src/users/users.repository.js';
import type { Role, StudentProfile, User } from '../../src/users/user.types.js';

export const TEST_PASSWORD = 'correct horse battery';

export interface TestApp {
  app: NestExpressApplication;
  http: ReturnType<typeof request>;
  /** Creates an account directly (no policy) and signs it in through the real route. */
  signedIn(roles: Role[], extra?: { providerId?: string; student?: StudentProfile }): Promise<SignedInUser>;
  uniqueEmail(prefix: string): string;
}

export interface SignedInUser {
  user: User;
  email: string;
  accessToken: string;
  refreshToken: string;
  /** `{ authorization: 'Bearer …' }` for `.set()`. */
  auth: { authorization: string };
}

/**
 * The full AppModule over the e2e MongoDB, set up like main.ts, with:
 * - a cheap PasswordHasher (the default costs ~0.3 s per hash),
 * - rate limits off (they're tested in app.e2e-spec.ts).
 * Accounts get unique emails, so suites and tests don't depend on each other's data.
 */
export async function createTestApp(
  options: {
    /** Extra provider overrides, e.g. `QUEUE_OPTIONS` to consume from a queue of the test's own. */
    override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  } = {},
): Promise<TestApp> {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PasswordHasher)
    .useValue(new PasswordHasher({ logN: 10 }))
    .overrideProvider(ThrottlerStorage)
    .useValue({
      increment: async () => ({ totalHits: 1, timeToExpire: 60, isBlocked: false, timeToBlockExpire: 0 }),
    });
  if (options.override) builder = options.override(builder);
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: createLogger('test') });
  configureApp(app);
  await app.init();
  const http = request(app.getHttpServer());

  let seq = 0;
  const uniqueEmail = (prefix: string) =>
    `${prefix.replace(/[^a-z0-9]/gi, '')}.${Date.now()}.${process.pid}.${seq++}@example.edu`;

  async function signedIn(
    roles: Role[],
    extra: { providerId?: string; student?: StudentProfile } = {},
  ): Promise<SignedInUser> {
    const email = uniqueEmail(roles[0]);
    const user = await app.get(UsersRepository).create({
      email,
      passwordHash: await app.get(PasswordHasher).hash(TEST_PASSWORD),
      displayName: `Test ${roles.join('+')}`,
      roles,
      ...extra,
    });
    const res = await http.post('/api/v1/auth/sign-in').send({ email, password: TEST_PASSWORD }).expect(200);
    return {
      user,
      email,
      accessToken: res.body.accessToken,
      refreshToken: res.body.refreshToken,
      auth: { authorization: `Bearer ${res.body.accessToken}` },
    };
  }

  return { app, http, signedIn, uniqueEmail };
}
