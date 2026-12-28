import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { UsersRepository } from '../users/users.repository.js';
import { InboundMessageHandler } from './inbound-message.handler.js';
import { looksLikeLinkCommand, parseLinkCommand } from './link-code.js';
import { maskPhone } from './phone.js';
import { WhatsAppChannel } from './whatsapp.channel.js';
import type { WhatsAppInboundJob } from './whatsapp-inbound.scheduler.js';
import { WhatsAppLinkService } from './whatsapp-link.service.js';
import { WhatsAppMessagesRepository } from './whatsapp-messages.repository.js';
import { WhatsAppMessenger } from './whatsapp-messenger.service.js';
import { WhatsAppTexts } from './whatsapp.texts.js';
import { ONBOARDING_REPEAT_MS, type WhatsAppMessage } from './whatsapp.types.js';

/**
 * Handles one stored inbound message (plan §5.1 step 2): find the student by number, mark the
 * message read, show "typing…", then either link the number (`LINK 123456`), onboard an
 * unknown number, or pass the message to `InboundMessageHandler` and send its replies.
 * Idempotent: the message is claimed first, so a redelivered or concurrent job is skipped.
 */
@Injectable()
export class WhatsAppProcessor {
  private readonly logger = new Logger('WhatsApp');
  private readonly webAppUrl?: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly messages: WhatsAppMessagesRepository,
    private readonly users: UsersRepository,
    private readonly channel: WhatsAppChannel,
    private readonly messenger: WhatsAppMessenger,
    private readonly links: WhatsAppLinkService,
    private readonly handler: InboundMessageHandler,
  ) {
    this.webAppUrl = config.get('WEB_APP_URL', { infer: true });
  }

  /**
   * Handles the message once. A failure gives the claim back and rethrows, so the queue
   * retries; on the final attempt the message is marked `failed` instead.
   */
  async process(job: WhatsAppInboundJob, options: { finalAttempt?: boolean } = {}): Promise<void> {
    const message = await this.messages.claimInbound(job.messageId);
    if (!message) return; // already handled, being handled, or not ours

    try {
      await this.acknowledgeReceipt(message);
      const studentId = await this.respond(message);
      await this.messages.markInbound(message.id, 'processed', studentId ?? undefined);
    } catch (error) {
      if (options.finalAttempt) await this.messages.markInbound(message.id, 'failed');
      else await this.messages.releaseInbound(message.id);
      throw error;
    }
  }

  /** Returns the student the message belongs to, if any (after linking, the new one). */
  private async respond(message: WhatsAppMessage): Promise<string | null> {
    const reply = (text: string, kind: 'reply' | 'onboarding' | 'link_result', studentId?: string) =>
      this.messenger.sendText({ to: message.chatJid, waId: message.waId, text, kind, studentId });

    const code = parseLinkCommand(message.text);
    if (code) {
      const result = await this.links.link(message.waId, code);
      if (result.outcome === 'linked') {
        await reply(WhatsAppTexts.linked(), 'link_result', result.userId);
        return result.userId;
      }
      await reply(
        result.outcome === 'rate_limited' ? WhatsAppTexts.rateLimited() : WhatsAppTexts.invalidCode(),
        'link_result',
      );
      return (await this.users.findByWhatsappWaId(message.waId))?.id ?? null;
    }

    const student = await this.users.findByWhatsappWaId(message.waId);
    if (!student) {
      if (looksLikeLinkCommand(message.text)) {
        await reply(WhatsAppTexts.invalidCode(), 'link_result');
      } else if (await this.mayOnboard(message.waId)) {
        await reply(WhatsAppTexts.onboarding(this.webAppUrl), 'onboarding');
      }
      return null;
    }

    if (message.media?.status === 'rejected') {
      await reply(WhatsAppTexts.mediaRejected(), 'reply', student.id);
    }
    const media =
      message.media?.status === 'stored' && message.media.objectKey
        ? { objectKey: message.media.objectKey, contentType: message.media.contentType, size: message.media.size }
        : undefined;
    const { replies } = await this.handler.handle({
      studentId: student.id,
      waId: message.waId,
      text: message.text,
      messageId: message.id,
      ...(media && { media }),
    });
    for (const text of replies) {
      if (text.trim()) await reply(text, 'reply', student.id);
    }
    return student.id;
  }

  /** One onboarding text per number per hour, so a chatty unknown number isn't spammed. */
  private async mayOnboard(waId: string): Promise<boolean> {
    const last = await this.messages.lastOutbound(waId, 'onboarding');
    return !last || Date.now() - last.getTime() >= ONBOARDING_REPEAT_MS;
  }

  /** Blue ticks and "typing…": nice to have, so failures are logged and ignored. */
  private async acknowledgeReceipt(message: WhatsAppMessage) {
    if (!this.channel.enabled) return;
    try {
      await this.channel.markRead({
        messageId: message.waMessageId,
        chat: message.chatJid,
        sender: message.senderJid ?? message.chatJid,
      });
      await this.channel.setTyping(message.chatJid, 'composing');
    } catch (error) {
      this.logger.warn('WhatsApp read receipt or typing indicator failed', {
        from: maskPhone(message.waId),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
