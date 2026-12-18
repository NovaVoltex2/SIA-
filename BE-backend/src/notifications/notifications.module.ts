import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailModule, SmtpTransport } from '@nestjs/mail';
import { MongooseModule } from '@nestjs/mongoose';
import type { Env } from '../config/env.schema.js';
import { UsersModule } from '../users/users.module.js';
import { WhatsAppCoreModule } from '../whatsapp/whatsapp.module.js';
import { AfricasTalkingSmsSender } from './channels/africastalking.sms.js';
import { NOTIFICATION_CHANNELS } from './channels/channel.types.js';
import { EmailChannel } from './channels/email.channel.js';
import { SMS_SENDER, SmsChannel, UnconfiguredSmsSender } from './channels/sms.channel.js';
import { WhatsAppNotificationChannel } from './channels/whatsapp.channel.js';
import { NotificationDelivery } from './notification-delivery.service.js';
import { NotificationStream } from './notification-stream.service.js';
import {
  NotificationEntity,
  NotificationPrefsEntity,
  NotificationPrefsSchema,
  NotificationSchema,
} from './notification.schema.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsListener } from './notifications.listener.js';
import { NotificationPrefsRepository, NotificationsRepository } from './notifications.repository.js';
import { NotificationsService } from './notifications.service.js';

/**
 * Notifications (plan §5.4): `NotificationsService.dispatch()`, the inbox routes and SSE
 * stream, the Response event listeners, and the delivery handler the worker runs. Needs
 * `QueueModule.forRoot()` in the root module. Configures `MailModule` (global): other modules
 * inject `Mailer` rather than configuring mail again.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: NotificationEntity.name, schema: NotificationSchema },
      { name: NotificationPrefsEntity.name, schema: NotificationPrefsSchema },
    ]),
    MailModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        transport: new SmtpTransport({ url: config.get('SMTP_URL', { infer: true }) }),
        from: config.get('MAIL_FROM', { infer: true }),
        // SQS redelivers failed notifications with backoff; one quick retry covers blips.
        retry: 2,
      }),
    }),
    UsersModule,
    WhatsAppCoreModule,
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsRepository,
    NotificationPrefsRepository,
    NotificationsService,
    NotificationStream,
    NotificationsListener,
    NotificationDelivery,
    EmailChannel,
    SmsChannel,
    WhatsAppNotificationChannel,
    {
      provide: SMS_SENDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const username = config.get('AFRICASTALKING_USERNAME', { infer: true });
        const apiKey = config.get('AFRICASTALKING_API_KEY', { infer: true });
        const senderId = config.get('AFRICASTALKING_SENDER_ID', { infer: true });
        return username && apiKey
          ? new AfricasTalkingSmsSender({ username, apiKey, ...(senderId && { senderId }) })
          : new UnconfiguredSmsSender();
      },
    },
    {
      provide: NOTIFICATION_CHANNELS,
      inject: [EmailChannel, SmsChannel, WhatsAppNotificationChannel],
      useFactory: (...channels: (EmailChannel | SmsChannel | WhatsAppNotificationChannel)[]) => channels,
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
