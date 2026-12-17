import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller.js';

@Module({
  // On SIGTERM, /ready answers 503 for this long before Nest closes,
  // so App Runner stops routing traffic to this instance first.
  imports: [TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 2_000 })],
  controllers: [HealthController],
})
export class HealthModule {}
