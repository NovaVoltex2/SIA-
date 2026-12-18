import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { ResponseModule } from '../response/response.module.js';
import { UsersModule } from '../users/users.module.js';
import { AuditContextMiddleware } from './audit-context.js';
import { AuditEventsListener } from './audit-events.listener.js';
import { AuditLogsRepository } from './audit-logs.repository.js';
import { AuditController } from './audit.controller.js';
import { AuditInterceptor } from './audit.interceptor.js';
import { AuditPolicy } from './audit.policy.js';
import { AuditLogEntity, AuditLogSchema } from './audit.schema.js';
import { AuditService } from './audit.service.js';

/**
 * The audit trail (`audit_logs`). Global: any module can inject AuditService, and `@Audited()`
 * works on any route (the interceptor is app-wide and only acts on decorated handlers).
 */
@Global()
@Module({
  imports: [
    MongooseModule.forFeature([{ name: AuditLogEntity.name, schema: AuditLogSchema }]),
    UsersModule,
    ResponseModule,
  ],
  controllers: [AuditController],
  providers: [
    AuditLogsRepository,
    AuditService,
    AuditPolicy,
    AuditEventsListener,
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
  exports: [AuditService],
})
export class AuditModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuditContextMiddleware).forRoutes('{*splat}');
  }
}
