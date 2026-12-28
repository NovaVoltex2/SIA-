import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { AuthStoresModule } from './auth/auth-stores.module.js';
import { authenticationOptions } from './auth/authentication.config.js';
import { EncryptionModule } from './common/encryption/encryption.module.js';
import { DistributedLocksModule } from './common/locks/distributed-locks.module.js';
import { envSchema } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { FilesModule } from './files/files.module.js';
import { PendingUploadsJob } from './files/pending-uploads.job.js';
import { FollowUpsJob } from './follow-ups/follow-ups.job.js';
import { FollowUpsModule } from './follow-ups/follow-ups.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { StalledIngestionJob } from './knowledge/stalled-ingestion.job.js';
import { LlmModule } from './llm/llm.module.js';
import { AgentModule } from './agent/agent.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { NotificationsSweeper } from './notifications/notifications.sweeper.js';
import { observeEnabled, ObserveModule } from './observe.js';
import { QueueModule } from './queue/queue.module.js';
import { AuditModule } from './audit/audit.module.js';
import { WhatsAppWorkerModule } from './whatsapp/whatsapp.module.js';

/** Jobs that only the worker runs (scheduled, on one instance). */
@Module({
  imports: [NotificationsModule, FollowUpsModule, FilesModule, KnowledgeModule],
  providers: [NotificationsSweeper, FollowUpsJob, PendingUploadsJob, StalledIngestionJob],
})
class WorkerJobsModule {}

/**
 * The worker process (`src/worker.ts`): SQS consumers and scheduled jobs, no API routes.
 * Feature modules come in for their repositories and queue handlers; their controllers are
 * never mounted, since the worker has no Nest HTTP server. The authentication and
 * authorization modules are here only because feature services inject their context.
 */
@Module({
  imports: [
    ObserveModule.forRoot({
      enabled: observeEnabled,
      appKey: process.env.OBSERVE_APP_KEY ?? '',
      appSecret: process.env.OBSERVE_APP_SECRET ?? '',
      serviceId: 'sia-worker',
    }),
    ConfigModule.forRoot({ isGlobal: true, cache: true, validationSchema: envSchema }),
    EventEmitterModule.forRoot(),
    DatabaseModule,
    EncryptionModule,
    AuthenticationModule.forRootAsync({ inject: [ConfigService], useFactory: authenticationOptions }),
    AuthStoresModule,
    AuthorizationModule.forRoot(),
    QueueModule.forRoot({ consume: true }),
    ScheduleModule.forRoot(),
    DistributedLocksModule,
    NotificationsModule,
    // whatsapp.inbound jobs and the session check; AuditModule records their events (links,
    // sent messages) here too, since they happen in this process.
    WhatsAppWorkerModule,
    AuditModule,
    // Knowledge ingestion (`knowledge.ingest` jobs): the documents disk, the models, the handler.
    FilesModule,
    LlmModule,
    KnowledgeModule,
    // The assistant answers WhatsApp messages (whatsapp.inbound jobs run here).
    AgentModule,
    // Follow-ups: the listeners (the assistant moves cases here too) and the executor job.
    FollowUpsModule,
    WorkerJobsModule,
  ],
})
export class WorkerModule {}
