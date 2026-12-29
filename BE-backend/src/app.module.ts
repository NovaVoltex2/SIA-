import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { apiAuthenticationOptions } from './auth/authentication.config.js';
import { EncryptionModule } from './common/encryption/encryption.module.js';
import { RateLimitModule } from './common/rate-limit.module.js';
import { envSchema } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { FilesModule } from './files/files.module.js';
import { FollowUpsModule } from './follow-ups/follow-ups.module.js';
import { HealthModule } from './health/health.module.js';
import { InsightsModule } from './insights/insights.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { ConversationsModule } from './conversations/conversations.module.js';
import { AgentModule } from './agent/agent.module.js';
import { LlmModule } from './llm/llm.module.js';
import { NetworkModule } from './network/network.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { observeEnabled, ObserveModule } from './observe.js';
import { QueueModule } from './queue/queue.module.js';
import { ResponseModule } from './response/response.module.js';
import { InvitesModule } from './users/invites.module.js';
import { UsersModule } from './users/users.module.js';
import { WhatsAppModule } from './whatsapp/whatsapp.module.js';

@Module({
  imports: [
    // First, so requests and jobs are traced from the start (and still reported at shutdown).
    ObserveModule.forRoot({
      enabled: observeEnabled,
      appKey: process.env.OBSERVE_APP_KEY ?? '',
      appSecret: process.env.OBSERVE_APP_SECRET ?? '',
      serviceId: 'sia-be',
      http: {
        ignore: ['/health', '/ready'],
        getUserId: (req) => String((req as { user?: { id?: string } }).user?.id ?? 'anonymous'),
      },
    }),
    // Validates every environment variable at startup; values are read through ConfigService.
    ConfigModule.forRoot({ isGlobal: true, cache: true, validationSchema: envSchema }),
    EventEmitterModule.forRoot(),
    DatabaseModule,
    EncryptionModule,
    // Sends to SQS; consumes only with QUEUE_CONSUMERS_ENABLED (the worker, src/worker.ts, always does).
    QueueModule.forRoot(),

    // Global guards run in this order: authentication sets the user, authorization checks it.
    // Every route needs a signed-in user unless marked @Public(), and a @Can() check or @Can.Anyone().
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: apiAuthenticationOptions,
    }),
    AuthorizationModule.forRoot(),

    HealthModule,
    UsersModule,
    AuthModule,
    NetworkModule,
    ResponseModule,
    FilesModule,
    InsightsModule,
    AuditModule,
    NotificationsModule,
    WhatsAppModule,
    LlmModule,
    KnowledgeModule,
    ConversationsModule,
    AgentModule,
    FollowUpsModule,
    InvitesModule,
    // Feature modules (intelligence, notifications...) go here, before RateLimitModule.

    // Last: its guard runs after authentication, so limits can count per user.
    RateLimitModule,
  ],
})
export class AppModule {}
