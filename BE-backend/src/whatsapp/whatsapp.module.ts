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
import { MyWhatsAppController, WhatsAppWebhookController } from './whatsapp.controller.js';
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
    WhatsAppMessenger,
    WhatsAppProcessor,
    WhatsAppInboundJobs,
  ],
  exports: [WhatsAppChannel, WhatsAppMessenger, WhatsAppMessagesRepository, WhatsAppLinkService],
})
export class WhatsAppCoreModule {}

/**
 * The API side: `POST /webhooks/whatsapp` (store, then enqueue) and `/me/whatsapp/link-code`.
 * Needs the `documents` disk (registered globally by FilesModule) for incoming media.
 */
@Module({
  imports: [WhatsAppCoreModule],
  controllers: [WhatsAppWebhookController, MyWhatsAppController],
  providers: [
    { provide: WhatsAppInboundScheduler, useClass: QueueWhatsAppInboundScheduler },
    WhatsAppWebhookService,
    WuzapiSignatureGuard,
    WhatsAppPolicy,
  ],
  exports: [WhatsAppCoreModule],
})
export class WhatsAppModule {}

/** The worker side: the session check (scheduled, one instance). */
@Module({
  imports: [WhatsAppCoreModule],
  providers: [WhatsAppSessionMonitor],
})
export class WhatsAppWorkerModule {}
