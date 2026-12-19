import { Injectable } from '@nestjs/common';
import { UsersRepository } from '../../users/users.repository.js';
import { WhatsAppChannel, WhatsAppGatewayError } from '../../whatsapp/whatsapp.channel.js';
import { WhatsAppMessagesRepository } from '../../whatsapp/whatsapp-messages.repository.js';
import { WhatsAppRateLimiter } from '../../whatsapp/whatsapp-rate-limiter.js';
import type { Notification } from '../notification.types.js';
import { renderSms } from '../templates.js';
import { PermanentDeliveryError, type DeliveryOutcome, type NotificationChannel, type Recipient } from './channel.types.js';

/**
 * WhatsApp notifications through `WhatsAppChannel` (src/whatsapp), to the number the student
 * linked by OTP (never the SMS phone in preferences: only a linked number proved it's theirs).
 * The text is the SMS template: short, and says only that something happened. `skipped` when
 * the gateway isn't configured or no number is linked. Note: WuzAPI is unofficial; the plan
 * (§11) says reply only to students who wrote first, so keep WhatsApp an opt-in channel.
 * Over the outbound rate limit the row is deferred to the next minute (not an attempt): a
 * notification can wait, and nothing is lost.
 */
@Injectable()
export class WhatsAppNotificationChannel implements NotificationChannel {
  readonly channel = 'whatsapp' as const;

  constructor(
    private readonly whatsapp: WhatsAppChannel,
    private readonly users: UsersRepository,
    private readonly messages: WhatsAppMessagesRepository,
    private readonly limiter: WhatsAppRateLimiter,
  ) {}

  async deliver(notification: Notification, to: Recipient): Promise<DeliveryOutcome> {
    if (!this.whatsapp.enabled) return { status: 'skipped', reason: 'whatsapp not configured' };
    const waId = await this.users.findWhatsappWaId(to.userId);
    if (!waId) return { status: 'skipped', reason: 'no linked whatsapp number' };

    const decision = await this.limiter.acquire(waId);
    if (!decision.allowed) {
      return { status: 'deferred', until: decision.retryAt, reason: `whatsapp ${decision.scope} rate limit` };
    }

    const recipient = waId.startsWith('lid:') ? `${waId.slice(4)}@lid` : waId;
    const text = renderSms(notification.templateKey, to.language, notification.data);
    let messageId: string;
    try {
      ({ messageId } = await this.whatsapp.sendText(recipient, text));
    } catch (error) {
      // A 4xx from the gateway (bad number, not on WhatsApp) won't get better with retries.
      if (error instanceof WhatsAppGatewayError && error.status && error.status < 500) {
        throw new PermanentDeliveryError(error.message);
      }
      throw error;
    }
    await this.messages.insertOutbound({
      waMessageId: messageId,
      waId,
      chatJid: recipient,
      studentId: to.userId,
      text,
      kind: 'notification',
      status: 'sent',
    });
    return { status: 'sent', providerMessageId: messageId };
  }
}
