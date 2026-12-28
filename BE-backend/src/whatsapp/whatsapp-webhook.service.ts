import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDisk, StorageDisk } from '@nestjs/storage';
import { randomUUID } from 'node:crypto';
import { DOCUMENTS_DISK } from '../files/documents.disk.js';
import { maskPhone } from './phone.js';
import { WhatsAppInboundScheduler } from './whatsapp-inbound.scheduler.js';
import { classifyMedia } from './whatsapp-media.js';
import { WhatsAppMessagesRepository } from './whatsapp-messages.repository.js';
import { parseWuzapiEvent } from './wuzapi/wuzapi-webhook.js';
import {
  WhatsAppEvents,
  type InboundMedia,
  type InboundMessage,
  type StoredMedia,
  type WhatsAppMessageEventPayload,
} from './whatsapp.types.js';

export type WebhookOutcome = 'accepted' | 'duplicate' | 'ignored' | 'receipt';

/**
 * The webhook's synchronous part (plan §5.1 step 1): filter the event, store the message once
 * (unique provider id), move any media into SIA's bucket, and schedule processing. Kept short:
 * the gateway is waiting for the 200.
 */
@Injectable()
export class WhatsAppWebhookService {
  private readonly logger = new Logger('WhatsApp');

  constructor(
    private readonly messages: WhatsAppMessagesRepository,
    private readonly scheduler: WhatsAppInboundScheduler,
    @InjectDisk(DOCUMENTS_DISK) private readonly disk: StorageDisk,
    private readonly events: EventEmitter2,
  ) {}

  async receive(body: unknown): Promise<WebhookOutcome> {
    const event = parseWuzapiEvent(body);
    switch (event.kind) {
      case 'ignored':
        this.logger.debug(`WhatsApp event ignored: ${event.reason}`);
        return 'ignored';
      case 'receipt':
        await this.messages.applyReceipt(event.receipt);
        return 'receipt';
      case 'message':
        return this.store(event.message);
    }
  }

  private async store(message: InboundMessage): Promise<WebhookOutcome> {
    // Cheap check first, so a retried delivery doesn't upload its media again.
    if (await this.messages.exists(message.messageId)) return 'duplicate';

    const media = message.media ? await this.storeMedia(message.media) : undefined;
    const { message: stored, duplicate } = await this.messages.insertInbound({
      waMessageId: message.messageId,
      waId: message.waId,
      chatJid: message.replyTo,
      senderJid: message.senderJid,
      text: message.text,
      sentAt: message.timestamp,
      ...(media && { media }),
    });
    if (duplicate) {
      // Two deliveries raced past the check: the other one's record (and object) wins.
      if (media?.objectKey) await this.disk.delete(media.objectKey).catch(() => undefined);
      return 'duplicate';
    }

    this.emit({ messageId: stored.id, hasMedia: !!media });
    // If this throws, the webhook answers 500 and WuzAPI retries; the retry is a duplicate, so
    // the record stays `received`. Phase 6: a sweeper re-schedules old `received` records.
    await this.scheduler.schedule({ messageId: stored.id });
    this.logger.debug(`WhatsApp message stored from ${maskPhone(message.waId)}`);
    return 'accepted';
  }

  /** Into the documents bucket under a server-generated key, or recorded as refused. */
  private async storeMedia(media: InboundMedia): Promise<StoredMedia> {
    const verdict = classifyMedia(media);
    if (!verdict.accepted) {
      return {
        contentType: media.contentType.slice(0, 100),
        size: media.data.length,
        status: 'rejected',
        rejectedReason: verdict.reason,
      };
    }
    const objectKey = `whatsapp/${randomUUID()}`;
    await this.disk.put(objectKey, media.data, {
      contentType: verdict.contentType,
      contentLength: media.data.length,
    });
    return { objectKey, contentType: verdict.contentType, size: media.data.length, status: 'stored' };
  }

  private emit(payload: WhatsAppMessageEventPayload) {
    try {
      this.events.emit(WhatsAppEvents.messageReceived, payload);
    } catch (error) {
      this.logger.error('Listener for whatsapp.message_received failed', error as Error);
    }
  }
}
