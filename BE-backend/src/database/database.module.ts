import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import type { Env } from '../config/env.schema.js';

/**
 * The MongoDB connection (Atlas in production, Atlas Local in development).
 * Feature modules register their models with MongooseModule.forFeature().
 */
@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        uri: config.get('MONGODB_URI', { infer: true }),
        appName: 'sia-be',
        // Fail fast at boot instead of hanging when the database is unreachable.
        serverSelectionTimeoutMS: 5_000,
        retryAttempts: 3,
        retryDelay: 2_000,
        // Index builds belong to a release step in production, not every instance at boot.
        autoIndex: config.get('NODE_ENV', { infer: true }) !== 'production',
      }),
    }),
  ],
})
export class DatabaseModule {}
