import type { AuthenticationStorage } from '@nestjs/authentication';
import { authenticationStoreContract } from '@nestjs/authentication/testing';
import mongoose, { type Connection } from 'mongoose';
import { MongoRefreshTokenStore } from '../src/auth/mongo-refresh-token.store.js';

/** The package's own rules for a RefreshTokenStore, run against MongoDB. */
describe('MongoRefreshTokenStore (contract)', () => {
  let connection: Connection;
  const noRegistry = { registerSource: () => {} } as unknown as AuthenticationStorage;

  beforeAll(async () => {
    connection = await mongoose
      .createConnection(process.env.MONGODB_URI!, { dbName: `${new URL(process.env.MONGODB_URI!).pathname.slice(1) || 'sia_test'}_auth_store` })
      .asPromise();
    await connection.dropDatabase();
    await new MongoRefreshTokenStore(connection, noRegistry).onModuleInit();
  });

  afterAll(async () => {
    await connection.dropDatabase();
    await connection.close();
  });

  const cases = authenticationStoreContract(
    () => ({ refreshTokens: new MongoRefreshTokenStore(connection, noRegistry) }),
    { contracts: ['refreshTokens'], concurrent: true },
  );

  it('runs at least one case', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const testCase of cases) {
    it(testCase.name, () => testCase.run());
  }
});
