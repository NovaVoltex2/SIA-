import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../users/users.module.js';
import {
  AcknowledgeInboundMessageHandler,
  DelegatingInboundMessageHandler,
  InboundMessageHandler,
} from './inbound-message.handler.js';
import { LinkCodesRepository } from './link-codes.repository.js';
import { WhatsAppChannel } from './whatsapp.channel.js';
import { AdminWhatsAppController, MyWhatsAppController, WhatsAppWebhookController } from './whatsapp.controller.js';
import { WhatsAppAdminService } from './whatsapp-admin.service.js';
import { WhatsAppInboundSweep, WhatsAppInboundSweeper } from './whatsapp-inbound.sweeper.js';
import { WhatsAppRateCounters, WhatsAppRateLimiter } from './whatsapp-rate-limiter.js';
import {
  QueueWhatsAppInboundScheduler,
  WhatsAppInboundJobs,
  WhatsAppInboundScheduler,
} from './whatsapp-inbound.scheduler.js';
import { WhatsAppLinkService } from './whatsapp-link.service.js';
import { WhatsAppMessagesRepository } from './whatsapp-messages.repository.js';
import { WhatsAppMessenger } from './whatsapp-messenger.service.js';
import { WhatsAppPolicy } from './whatsapp.policy.js';
import { WhatsAppProcessor } from './whatsapp.processor.js';
import {
  WhatsAppLinkCodeEntity,
  WhatsAppLinkCodeSchema,
  WhatsAppLinkFailureEntity,
  WhatsAppLinkFailureSchema,
  WhatsAppMessageEntity,
  WhatsAppMessageSchema,
  WhatsAppRateCounterEntity,
  WhatsAppRateCounterSchema,
} from './whatsapp.schema.js';
import { WhatsAppSessionMonitor } from './whatsapp-session.monitor.js';
import { WhatsAppWebhookService } from './whatsapp-webhook.service.js';
import { WuzapiWhatsAppChannel } from './wuzapi/wuzapi.channel.js';
import { WuzapiSignatureGuard } from './wuzapi/wuzapi-signature.guard.js';

/**
 * What both processes need: the channel (WuzAPI for the MVP; Phase 7 binds `WhatsAppChannel`
 * to a Cloud API adapter here), the collections, linking, sending and the `whatsapp.inbound`
 * queue handler (which only runs where the queue consumes: the worker).
 * Exports `WhatsAppChannel` for notifications and `WhatsAppMessenger` for anything that sends.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WhatsAppMessageEntity.name, schema: WhatsAppMessageSchema },
      { name: WhatsAppLinkCodeEntity.name, schema: WhatsAppLinkCodeSchema },
      { name: WhatsAppLinkFailureEntity.name, schema: WhatsAppLinkFailureSchema },
      { name: WhatsAppRateCounterEntity.name, schema: WhatsAppRateCounterSchema },
    ]),
    UsersModule,
  ],
  providers: [
    { provide: WhatsAppChannel, useClass: WuzapiWhatsAppChannel },
    // The AI agent answers when AgentModule is loaded (it provides INBOUND_MESSAGE_AGENT);
    // otherwise the fixed acknowledgement does.
    AcknowledgeInboundMessageHandler,
    { provide: InboundMessageHandler, useClass: DelegatingInboundMessageHandler },
    WhatsAppMessagesRepository,
    LinkCodesRepository,
    WhatsAppLinkService,
    WhatsAppRateCounters,
    WhatsAppRateLimiter,
    WhatsAppMessenger,
    WhatsAppProcessor,
    WhatsAppInboundJobs,
    { provide: WhatsAppInboundScheduler, useClass: QueueWhatsAppInboundScheduler },
    WhatsAppInboundSweep,
  ],
  exports: [
    WhatsAppChannel,
    WhatsAppMessenger,
    WhatsAppMessagesRepository,
    WhatsAppLinkService,
    WhatsAppRateLimiter,
    WhatsAppInboundScheduler,
    WhatsAppInboundSweep,
  ],
})
export class WhatsAppCoreModule {}

/**
 * The API side: `POST /webhooks/whatsapp` (store, then enqueue), `/me/whatsapp` (link code,
 * status, unlink) and `/admin/whatsapp/*` (re-pairing).
 * Needs the `documents` disk (registered globally by FilesModule) for incoming media.
 */
@Module({
  imports: [WhatsAppCoreModule],
  controllers: [WhatsAppWebhookController, MyWhatsAppController, AdminWhatsAppController],
  providers: [
    WhatsAppWebhookService,
    WhatsAppAdminService,
    WuzapiSignatureGuard,
    WhatsAppPolicy,
  ],
  exports: [WhatsAppCoreModule],
})
export class WhatsAppModule {}

/** The worker side: the session check and the inbound sweeper (scheduled, one instance each). */
@Module({
  imports: [WhatsAppCoreModule],
  providers: [WhatsAppSessionMonitor, WhatsAppInboundSweeper],
})
export class WhatsAppWorkerModule {}
