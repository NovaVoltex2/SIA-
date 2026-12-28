/**
 * Synthetic WuzAPI webhook bodies (WEBHOOK_FORMAT=json), shaped after WuzAPI v1.1.2's source
 * (wmiau.go myEventHandler, helpers.go postHookWithHmac, media.go): `type`, whatsmeow's event
 * under `event`, plus `userID` and `instanceName`. Replace with captured payloads once a test
 * number is paired (docs/INFRASTRUCTURE_PLAN.md, "Capturing real payloads"); never commit real
 * numbers or texts.
 */
import { randomBytes } from 'node:crypto';

/** A fake Cameroon mobile, unique per call (the 677 prefix, random digits). */
export function fakeCameroonNumber(): string {
  return `2376${String(70_000_000 + Math.floor(Math.random() * 9_999_999)).padStart(8, '0')}`;
}

export const SIA_NUMBER = '237699000000';

export function messageId(): string {
  return `3EB0${randomBytes(8).toString('hex').toUpperCase()}`;
}

interface MessageOptions {
  from: string;
  text?: string;
  id?: string;
  isFromMe?: boolean;
  chat?: string;
  isGroup?: boolean;
  media?: { base64: string; mimeType: string; fileName?: string };
  /** WhatsApp's LID addressing: Sender is a LID, SenderAlt the phone JID. */
  lid?: string;
}

export function messageEvent(options: MessageOptions) {
  const senderJid = `${options.from}@s.whatsapp.net`;
  const sender = options.lid ? `${options.lid}@lid` : senderJid;
  const chat = options.chat ?? sender;
  return {
    type: 'Message',
    event: {
      Info: {
        Chat: chat,
        Sender: sender,
        ...(options.lid && { SenderAlt: senderJid }),
        IsFromMe: options.isFromMe ?? false,
        IsGroup: options.isGroup ?? chat.endsWith('@g.us'),
        AddressingMode: options.lid ? 'lid' : 'pn',
        BroadcastListOwner: '',
        ID: options.id ?? messageId(),
        ServerID: 0,
        Type: options.media ? 'media' : 'text',
        PushName: 'Test Student',
        Timestamp: new Date().toISOString(),
        Category: '',
        Multicast: false,
        MediaType: options.media ? 'image' : '',
        Edit: '',
      },
      Message: options.media
        ? { imageMessage: { caption: options.text ?? '', mimetype: options.media.mimeType } }
        : { conversation: options.text ?? '' },
      IsEphemeral: false,
      IsViewOnce: false,
      IsEdit: false,
    },
    ...options.media,
    userID: '1',
    instanceName: 'sia',
  };
}

export function receiptEvent(ids: string[], state: 'Read' | 'Delivered' | 'ReadSelf', from: string) {
  return {
    type: 'ReadReceipt',
    state,
    event: {
      Chat: `${from}@s.whatsapp.net`,
      Sender: `${from}@s.whatsapp.net`,
      IsFromMe: false,
      IsGroup: false,
      MessageIDs: ids,
      Timestamp: new Date().toISOString(),
      Type: state === 'Delivered' ? '' : 'read',
    },
    userID: '1',
    instanceName: 'sia',
  };
}

/** The smallest valid PNG (1×1). */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
