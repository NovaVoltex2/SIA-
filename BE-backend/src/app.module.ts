import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { RateLimitModule } from './common/rate-limit.module.js';
import { envSchema } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { observeEnabled, ObserveModule } from './observe.js';

@Module({
  imports: [
    // First, so requests and jobs are traced from the start (and still reported at shutdown).
    ObserveModule.forRoot({
      enabled: observeEnabled,
      appKey: process.env.OBSERVE_APP_KEY ?? '',
      appSecret: process.env.OBSERVE_APP_SECRET ?? '',
      serviceId: 'sia-be',
      http: { ignore: ['/health', '/ready'] },
    }),
    // Validates every environment variable at startup; values are read through ConfigService.
    ConfigModule.forRoot({ isGlobal: true, cache: true, validationSchema: envSchema }),
    EventEmitterModule.forRoot(),
    DatabaseModule,
    HealthModule,
    // Feature modules (auth, network, response, intelligence...) go here, before RateLimitModule.
    RateLimitModule,
  ],
})
export class AppModule {}
