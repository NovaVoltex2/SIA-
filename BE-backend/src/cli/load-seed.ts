/**
 * Synthetic data and access tokens for the k6 load tests (load/README.md). Safe to run again:
 * accounts, providers and conversations are reused, requests and notifications topped up.
 *
 *   pnpm run load:seed                  # 20 students, 20 providers, 5 requests per student
 *   LOAD_STUDENTS=50 pnpm run load:seed
 *
 * Refused in production. Everything it creates is made up and easy to find: emails end in
 * `@load.sia.invalid`, providers are named "Load Test Provider NN", the category is `load-test`.
 * Writes `load/.fixtures.json` (gitignored: it holds access tokens) for the k6 scripts. The tokens
 * are signed with this environment's AUTH_ACCESS_TOKEN_KEY and live AUTH_ACCESS_TOKEN_TTL, so run
 * the seed with the API's environment, shortly before the test, and with a TTL longer than the run.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { createLogger } from '../app.setup.js';
import { ConversationsRepository } from '../conversations/conversations.repository.js';
import { CategoriesRepository } from '../network/categories.repository.js';
import { ProvidersRepository } from '../network/providers.repository.js';
import { NotificationsRepository } from '../notifications/notifications.repository.js';
import { RequestsRepository } from '../response/requests.repository.js';
import { UsersRepository } from '../users/users.repository.js';
import type { Role, User } from '../users/user.types.js';

const logger = new Logger('load-seed');

const CATEGORY = 'load-test';
const EMAIL_DOMAIN = 'load.sia.invalid';
const PROVIDER_PREFIX = 'Load Test Provider';

const count = (name: string, fallback: number, max: number) => {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} must be 1..${max}`);
  return value;
};

export interface LoadFixtures {
  generatedAt: string;
  /** When the earliest token expires: rerun the seed before then. */
  tokensExpireAt: string;
  category: string;
  providerQuery: string;
  providerIds: string[];
  officer: { token: string };
  students: { token: string; refs: string[]; conversationId: string }[];
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('load:seed writes synthetic data: refused in production (NODE_ENV=production)');
  }
  const studentCount = count('LOAD_STUDENTS', 20, 500);
  const providerCount = count('LOAD_PROVIDERS', 20, 200);
  const requestsPerStudent = count('LOAD_REQUESTS_PER_STUDENT', 5, 50);
  const notificationsPerStudent = count('LOAD_NOTIFICATIONS_PER_STUDENT', 10, 100);
  const out = resolve(process.env.LOAD_FIXTURES ?? 'load/.fixtures.json');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: createLogger() });
  try {
    const users = app.get(UsersRepository);
    const hasher = app.get(PasswordHasher);
    const tokens = app.get(TokenService);
    // Nobody signs in with these accounts: tokens are issued here. The password is thrown away.
    const unusablePassword = await hasher.hash(randomBytes(24).toString('base64'));

    const account = async (email: string, displayName: string, roles: Role[]): Promise<User> => {
      const existing = await users.findCredentials(email);
      if (existing) return existing.user;
      return users.create({
        email,
        displayName,
        roles,
        passwordHash: unusablePassword,
        ...(roles.includes('student') && { student: { institution: 'all' } }),
      });
    };

    await app.get(CategoriesRepository).createIfMissing({
      slug: CATEGORY,
      label: 'Load test (synthetic)',
      sensitivity: 'low',
      defaultUrgency: 'medium',
    });

    // Providers: verified and listed, so the public directory has something to page through.
    const providers = app.get(ProvidersRepository);
    const existing = await providers.search({
      q: `"${PROVIDER_PREFIX}"`,
      listedOnly: false,
      includeArchived: true,
      page: 1,
      limit: 100,
    });
    const byName = new Map(existing.items.map((p) => [p.name, p.id]));
    const providerIds: string[] = [];
    for (let i = 1; i <= providerCount; i++) {
      const name = `${PROVIDER_PREFIX} ${String(i).padStart(2, '0')}`;
      let id = byName.get(name);
      if (!id) {
        const created = await providers.create({
          name,
          type: i % 2 ? 'legal' : 'counselling',
          description: `Synthetic provider ${i} for load tests.`,
          categories: [CATEGORY],
          locations: [{ label: 'Load campus', city: i % 3 ? 'Buea' : 'Limbe', region: 'South-West' }],
          contact: { email: `provider${i}@${EMAIL_DOMAIN}` },
          acceptingReferrals: true,
          verification: { status: 'verified', by: 'load-seed', at: new Date(), note: 'Synthetic' },
        });
        await providers.addService(created.id, { name: `Load service ${i}`, categories: [CATEGORY], active: true });
        id = created.id;
      }
      providerIds.push(id);
    }

    const officer = await account(`officer@${EMAIL_DOMAIN}`, 'Load Officer', ['rights_officer']);
    const requests = app.get(RequestsRepository);
    const conversations = app.get(ConversationsRepository);
    const notifications = app.get(NotificationsRepository);

    const students: LoadFixtures['students'] = [];
    let createdRequests = 0;
    let createdNotifications = 0;
    for (let i = 1; i <= studentCount; i++) {
      const student = await account(`student${i}@${EMAIL_DOMAIN}`, `Load Student ${i}`, ['student']);

      const page = await requests.list({ studentId: student.id, limit: 50 });
      const refs = page.items.map((r) => r.ref);
      while (refs.length < requestsPerStudent) {
        const now = new Date();
        const request = await requests.create({
          studentId: student.id,
          category: CATEGORY,
          urgency: 'medium',
          status: 'submitted',
          title: `Load test request ${refs.length + 1}`,
          description: 'Synthetic request created by load:seed. No real person or case.',
          history: [{ status: 'submitted', by: student.id, at: now }],
        });
        refs.push(request.ref);
        createdRequests++;
      }

      const inbox = await notifications.listInbox({ userId: student.id, limit: notificationsPerStudent });
      const missing = notificationsPerStudent - inbox.items.length;
      if (missing > 0) {
        await notifications.insertMany(
          Array.from({ length: missing }, (_, n) => ({
            userId: student.id,
            channel: 'in_app' as const,
            templateKey: 'referral.accepted' as const,
            data: { ref: refs[n % refs.length] },
            priority: 'normal' as const,
            status: 'sent' as const,
            sentAt: new Date(),
          })),
        );
        createdNotifications += missing;
      }

      const [conversation] = (await conversations.listForStudent(student.id, 1)).items;
      const conversationId =
        conversation?.id ?? (await conversations.create({ studentId: student.id, channel: 'web' })).id;

      const issued = await tokens.issue(student.id, { method: 'password' });
      students.push({ token: issued.accessToken, refs, conversationId });
    }

    const officerToken = await tokens.issue(officer.id, { method: 'password' });
    const ttlSeconds = officerToken.expiresIn;
    const generatedAt = new Date();
    const fixtures: LoadFixtures = {
      generatedAt: generatedAt.toISOString(),
      tokensExpireAt: new Date(generatedAt.getTime() + ttlSeconds * 1000).toISOString(),
      category: CATEGORY,
      providerQuery: 'load test',
      providerIds,
      officer: { token: officerToken.accessToken },
      students,
    };
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(fixtures, null, 2), { mode: 0o600 });
    logger.log(
      `${providerIds.length} providers, ${students.length} students (${createdRequests} requests and ` +
        `${createdNotifications} notifications added); tokens valid until ${fixtures.tokensExpireAt}; wrote ${out}`,
    );
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
