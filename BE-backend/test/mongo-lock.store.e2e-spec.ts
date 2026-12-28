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
    // The contract checks expiry against wall-clock time: a lock must still be held at ttl/2 and
    // gone at ttl * 7/6. A round trip slower than ttl/2 fails it, and with every e2e suite on one
    // MongoDB a busy machine sees multi-second round trips, so give it a wide margin.
    { concurrent: true, ttl: 15_000 },
  );

  // Each case waits in real time (proportional to ttl) and uses its own key prefix, so run
  // them side by side rather than one after another.
  for (const { name, run: test } of cases) {
    it.concurrent(name, test, 90_000);
  }
});
