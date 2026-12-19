import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Mailer } from '@nestjs/mail';
import type { Env } from '../../config/env.schema.js';
import type { Notification } from '../notification.types.js';
import { renderEmail } from '../templates.js';
import type { DeliveryOutcome, NotificationChannel, Recipient } from './channel.types.js';

/** Email through `@nestjs/mail` over `SMTP_URL` (Mailpit locally, SES SMTP in production). */
@Injectable()
export class EmailChannel implements NotificationChannel {
  readonly channel = 'email' as const;

  constructor(
    private readonly mailer: Mailer,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async deliver(notification: Notification, to: Recipient, signal: AbortSignal): Promise<DeliveryOutcome> {
    const email = renderEmail(
      notification.templateKey,
      to.language,
      notification.data,
      this.config.get('WEB_APP_URL', { infer: true }),
    );
    const result = await this.mailer.send({
      to: to.email,
      subject: email.subject,
      text: email.text,
      html: email.html,
      locale: to.language,
      // Same Message-ID on a redelivery, so mail providers can drop the duplicate.
      idempotencyKey: `notification-${notification.id}`,
      signal,
    });
    return { status: 'sent', providerMessageId: result.providerMessageId ?? result.messageId };
  }
}
