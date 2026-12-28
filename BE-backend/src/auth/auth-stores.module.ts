import { Module } from '@nestjs/common';
import { MongoEmailTokenStore } from './mongo-email-token.store.js';
import { MongoMfaStore } from './mongo-mfa.store.js';
import { MongoRefreshTokenStore } from './mongo-refresh-token.store.js';
import { NoSessionStore } from './no-session.store.js';

/**
 * The MongoDB stores behind AuthenticationModule. Every process that imports AuthenticationModule
 * with `authenticationOptions` needs this module too (the API through AuthModule, the worker
 * directly): in production the package refuses to start on its in-memory defaults.
 */
@Module({
  providers: [MongoRefreshTokenStore, MongoMfaStore, MongoEmailTokenStore, NoSessionStore],
  exports: [MongoEmailTokenStore],
})
export class AuthStoresModule {}
