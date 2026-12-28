import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { maskPhone } from './phone.js';
import { WhatsAppChannel } from './whatsapp.channel.js';
import { WhatsAppMessagesRepository } from './whatsapp-messages.repository.js';
import { WhatsAppRateLimiter } from './whatsapp-rate-limiter.js';
import {
  WhatsAppEvents,
  type OutboundKind,
  type WhatsAppMessage,
  type WhatsAppMessageEventPayload,
} from './whatsapp.types.js';

export interface OutboundText {
  /** Where to send: the chat JID of the inbound message, or phone digits. */
  to: string;
  /** The number the conversation is with (stored for the history and the onboarding throttle). */
  waId: string;
  text: string;
  kind: OutboundKind;
  studentId?: string;
}

/**
 * Sends through `WhatsAppChannel` and records each message in `whatsapp_messages` (sent, or
 * `send_failed` under a local id), with an event for the audit log. Never throws: a failed
 * send is logged and recorded, and the caller goes on.
 *
 * Over the outbound rate limit (`WhatsAppRateLimiter`) the message is dropped, logged with the
 * reason and recorded as `send_failed`: these are replies to a message the student just sent,
 * produced by a turn that can't be replayed without repeating its effects, and a burst of more
 * than the per-recipient limit in a minute is the spam pattern the limit exists to stop.
 */
@Injectable()
export class WhatsAppMessenger {
  private readonly logger = new Logger('WhatsApp');

  constructor(
    private readonly channel: WhatsAppChannel,
    private readonly messages: WhatsAppMessagesRepository,
    private readonly events: EventEmitter2,
    private readonly limiter: WhatsAppRateLimiter,
  ) {}

  async sendText(message: OutboundText): Promise<WhatsAppMessage | null> {
    if (!this.channel.enabled) {
      this.logger.warn('WhatsApp reply not sent: the channel is disabled', { to: maskPhone(message.waId) });
      return null;
    }
    let waMessageId: string;
    let failed = false;
    try {
      const decision = await this.limiter.acquire(message.waId);
      if (!decision.allowed) {
        throw new Error(`rate limited (${decision.scope} limit reached until ${decision.retryAt.toISOString()})`);
      }
      ({ messageId: waMessageId } = await this.channel.sendText(message.to, message.text));
    } catch (error) {
      failed = true;
      waMessageId = `local:${randomUUID()}`;
      this.logger.error('WhatsApp send failed', {
        to: maskPhone(message.waId),
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const stored = await this.messages.insertOutbound({
      waMessageId,
      waId: message.waId,
      chatJid: message.to,
      ...(message.studentId && { studentId: message.studentId }),
      text: message.text,
      kind: message.kind,
      status: failed ? 'send_failed' : 'sent',
    });
    this.emit(failed ? WhatsAppEvents.sendFailed : WhatsAppEvents.messageSent, {
      messageId: stored.id,
      ...(stored.studentId && { studentId: stored.studentId }),
      kind: message.kind,
    });
    return stored;
  }

  private emit(name: string, payload: WhatsAppMessageEventPayload) {
    try {
      this.events.emit(name, payload);
    } catch (error) {
      this.logger.error(`Listener for ${name} failed`, error as Error);
    }
  }
}
