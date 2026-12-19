import { Module } from '@nestjs/common';
import { LocksModule } from '@nestjs/locks';
import { MongoLockStore } from './mongo-lock.store.js';

/**
 * `@nestjs/locks` backed by MongoDB (`MongoLockStore`): `Locks`, `@OnOneInstance()` and
 * `@WithoutOverlapping()` then hold across all instances. Imported by the worker (the
 * notification sweeper); import it in the root module of any process that runs locked jobs.
 */
@Module({
  imports: [LocksModule.forRoot({ ttl: '30s' })],
  providers: [MongoLockStore],
})
export class DistributedLocksModule {}
