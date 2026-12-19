import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Notification } from '../notification.types.js';
import { renderSms } from '../templates.js';
import type { DeliveryOutcome, NotificationChannel, Recipient } from './channel.types.js';

/** Sends one text message. Implementations: Africa's Talking, or the logging stand-in. */
export interface SmsSender {
  /** False when the provider has no credentials: rows are `skipped`. */
  readonly configured: boolean;
  send(to: string, message: string, signal?: AbortSignal): Promise<{ messageId?: string }>;
}

export const SMS_SENDER = Symbol('SMS_SENDER');

/** Used when Africa's Talking isn't configured: sends nothing, so SMS rows end `skipped`. */
export class UnconfiguredSmsSender implements SmsSender {
  readonly configured = false;
  async send(): Promise<{ messageId?: string }> {
    throw new Error('SMS is not configured (AFRICASTALKING_USERNAME / AFRICASTALKING_API_KEY)');
  }
}

@Injectable()
export class SmsChannel implements NotificationChannel {
  readonly channel = 'sms' as const;
  private readonly logger = new Logger(SmsChannel.name);

  constructor(@Inject(SMS_SENDER) private readonly sender: SmsSender) {}

  async deliver(notification: Notification, to: Recipient, signal: AbortSignal): Promise<DeliveryOutcome> {
    if (!this.sender.configured) {
      this.logger.debug(`SMS not configured: notification ${notification.id} skipped`);
      return { status: 'skipped', reason: 'sms not configured' };
    }
    if (!to.phone) return { status: 'skipped', reason: 'no phone number' };
    const { messageId } = await this.sender.send(
      to.phone,
      renderSms(notification.templateKey, to.language, notification.data),
      signal,
    );
    return { status: 'sent', ...(messageId && { providerMessageId: messageId }) };
  }
}
