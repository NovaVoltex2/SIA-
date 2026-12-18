import type { LocksStorage } from '@nestjs/locks';
import { lockStoreContract } from '@nestjs/locks/testing';
import mongoose, { type Connection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { MongoLockStore } from '../src/common/locks/mongo-lock.store.js';

/**
 * `MongoLockStore` against the `@nestjs/locks` store contract (expiry on the server's clock,
 * fencing tokens, and races with concurrent callers), on the e2e MongoDB.
 */
describe('MongoLockStore (e2e)', () => {
  let connection: Connection;
  let store: MongoLockStore;

  beforeAll(async () => {
    connection = await mongoose.createConnection(process.env.MONGODB_URI!).asPromise();
    store = new MongoLockStore(connection, { registerSource: () => undefined } as unknown as LocksStorage);
  });

  afterAll(async () => {
    await connection.close();
  });

  // A fresh key prefix per case: the shared database keeps every lock document forever.
  const cases = lockStoreContract(
    () => {
      const prefix = `contract:${randomUUID()}`;
      return {
        acquire: (key, owner, ttl) => store.acquire(`${prefix}:${key}`, owner, ttl),
        renew: (key, owner, ttl) => store.renew(`${prefix}:${key}`, owner, ttl),
        release: (key, owner) => store.release(`${prefix}:${key}`, owner),
      };
    },
    // A longer ttl than the default 2.5 s: the e2e suites share the database and load it.
    { concurrent: true, ttl: 6_000 },
  );

  for (const { name, run: test } of cases) {
    it(name, test, 60_000);
  }
});
