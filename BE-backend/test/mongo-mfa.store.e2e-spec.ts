import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import mongoose, { type Connection } from 'mongoose';
import { MongoMfaStore } from '../src/auth/mongo-mfa.store.js';

/** The package's own rules for an MfaStore, run against MongoDB. */
describe('MongoMfaStore (contract)', () => {
  let connection: Connection;
  const noRegistry = { registerSource: () => {} } as unknown as AuthenticationStorage;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(process.env.MONGODB_URI!, { dbName: `${new URL(process.env.MONGODB_URI!).pathname.slice(1) || 'sia_test'}_mfa_store` })
      .asPromise();
    await connection.dropDatabase();
    await new MongoMfaStore(connection, noRegistry).onModuleInit();
  });

  afterAll(async () => {
    await connection.dropDatabase();
    await connection.close();
  });

  const cases = authenticationStoreContract(
    () => ({ mfa: new MongoMfaStore(connection, noRegistry) }),
    { contracts: ['mfa'], concurrent: true },
  );

  it('runs at least one case', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const testCase of cases) {
    it(testCase.name, () => testCase.run());
  }
});
