import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.schema.js';

/**
 * Global rate limit. Import it LAST in AppModule: global guards run in module order,
 * so once authentication exists (Phase 2) its guard runs first and the tracker can
 * count per user instead of per IP.
 * Counts are in process memory: per instance. Move to shared storage before scaling out.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            ttl: config.get('THROTTLE_TTL_MS', { infer: true }),
            limit: config.get('THROTTLE_LIMIT', { infer: true }),
          },
        ],
        getTracker: (req: { user?: { id?: string }; ip?: string }) =>
          req.user?.id ? `user:${req.user.id}` : `ip:${req.ip}`,
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule {}
