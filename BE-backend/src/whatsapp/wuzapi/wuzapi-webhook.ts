/**
 * WuzAPI's webhook: signature check and payload parsing into provider-neutral `InboundEvent`s.
 *
 * Written against WuzAPI v1.1.2 (github.com/asternic/wuzapi, tag v1.1.2, 2026-12-16), read in
 * its source because API.md doesn't spell these out:
 * - With `WEBHOOK_FORMAT=json` the body is JSON: `{ type, event, userID, instanceName, ... }`
 *   (`helpers.go` postHookWithHmac). No `token` field is sent in JSON mode at v1.1.2; older
 *   versions sent one, so it is checked when present.
 * - `x-hmac-signature` = hex(HMAC-SHA256(key, raw body)) (`helpers.go` generateHmacSignature;
 *   media events: `media_delivery.go` mediaSignature, same scheme over the whole body). The
 *   user's key (`POST /session/hmac/config`) signs the user webhook; WUZAPI_GLOBAL_HMAC_KEY signs
 *   only the global webhook (WUZAPI_GLOBAL_WEBHOOK).
 * - `type: "Message"`: `event` is whatsmeow's `events.Message` marshalled by encoding/json:
 *   `event.Info` (MessageSource + MessageInfo: `Chat`, `Sender`, `SenderAlt`, `IsFromMe`,
 *   `IsGroup`, `ID`, `PushName`, `Timestamp`) and `event.Message` (the protobuf, json tags:
 *   `conversation`, `extendedTextMessage.text`, `imageMessage.caption`, ...). Downloaded media
 *   adds top-level `base64` (standard base64, no data: prefix), `mimeType` and `fileName`
 *   (`media.go`, media delivery `base64` or `both`).
 * - `type: "ReadReceipt"`: `event` is `events.Receipt` (`MessageIDs`, `Chat`, `IsFromMe`,
 *   `Timestamp`), with top-level `state`: `Read`, `ReadSelf` or `Delivered` (`wmiau.go`).
 *
 * The plan (§5.1) asks for a real captured payload as a fixture before trusting these names:
 * the zod schemas below are deliberately lenient (unknown fields pass), and the e2e fixtures in
 * `test/fixtures/wuzapi/` should be replaced by captured ones after pairing.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { isBroadcastJid, isGroupJid, isNewsletterJid, parseJid, phoneFromJid } from '../phone.js';
import { MAX_TEXT_LENGTH, type InboundEvent, type InboundMedia } from '../whatsapp.types.js';

export const WUZAPI_SIGNATURE_HEADER = 'x-hmac-signature';

/** hex(HMAC-SHA256(key, body)), as WuzAPI signs. */
export function wuzapiSignature(key: string, rawBody: Buffer | string): string {
  return createHmac('sha256', key).update(rawBody).digest('hex');
}

/**
 * Whether `header` is WuzAPI's signature of `rawBody` under `key`. Constant-time: the
 * comparison doesn't stop at the first wrong character. Case-insensitive hex.
 */
export function verifyWuzapiSignature(
  key: string,
  rawBody: Buffer | undefined,
  header: string | string[] | undefined,
): boolean {
  if (!rawBody || typeof header !== 'string') return false;
  const given = header.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  return timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(wuzapiSignature(key, rawBody), 'hex'));
}

/** Constant-time equality of two secrets (the optional payload `token`). */
export function sameSecret(a: string, b: string): boolean {
  const left = createHmac('sha256', 'compare').update(a).digest();
  const right = createHmac('sha256', 'compare').update(b).digest();
  return timingSafeEqual(left, right);
}

const jid = z.string().min(3).max(200);

const infoSchema = z.looseObject({
  ID: z.string().min(1).max(200),
  Chat: jid,
  Sender: jid.optional(),
  SenderAlt: jid.optional(),
  IsFromMe: z.boolean().optional().default(false),
  IsGroup: z.boolean().optional().default(false),
  PushName: z.string().max(200).optional(),
  Timestamp: z.string().optional(),
});

const captioned = z.looseObject({ caption: z.string().optional() }).optional();

const messageSchema = z.looseObject({
  conversation: z.string().optional(),
  extendedTextMessage: z.looseObject({ text: z.string().optional() }).optional(),
  imageMessage: captioned,
  videoMessage: captioned,
  documentMessage: z.looseObject({ caption: z.string().optional(), fileName: z.string().optional() }).optional(),
});

export const wuzapiMessagePayload = z.looseObject({
  type: z.literal('Message'),
  token: z.string().optional(),
  event: z.looseObject({ Info: infoSchema, Message: messageSchema.optional().nullable() }),
  base64: z.string().optional(),
  mimeType: z.string().max(200).optional(),
  fileName: z.string().max(500).optional(),
});

export const wuzapiReceiptPayload = z.looseObject({
  type: z.literal('ReadReceipt'),
  token: z.string().optional(),
  state: z.string().optional(),
  event: z.looseObject({
    MessageIDs: z.array(z.string().min(1).max(200)).max(1000),
    Chat: jid.optional(),
    IsFromMe: z.boolean().optional(),
    IsGroup: z.boolean().optional(),
    Timestamp: z.string().optional(),
  }),
});

const anyPayload = z.looseObject({ type: z.string().optional(), token: z.string().optional() });

/** The payload's `token` field, when WuzAPI sends one (older versions, form mode). */
export function payloadToken(body: unknown): string | undefined {
  const parsed = anyPayload.safeParse(body);
  return parsed.success ? parsed.data.token : undefined;
}

/** Filters and normalises one webhook body. Never throws. */
export function parseWuzapiEvent(body: unknown): InboundEvent {
  const base = anyPayload.safeParse(body);
  if (!base.success) return { kind: 'ignored', reason: 'malformed' };
  if (base.data.type === 'ReadReceipt') return parseReceipt(body);
  if (base.data.type !== 'Message') return { kind: 'ignored', reason: 'unsupported_event' };

  const parsed = wuzapiMessagePayload.safeParse(body);
  if (!parsed.success) return { kind: 'ignored', reason: 'malformed' };
  const { event } = parsed.data;
  const info = event.Info;

  if (info.IsFromMe) return { kind: 'ignored', reason: 'from_me' };
  if (info.IsGroup || isGroupJid(info.Chat)) return { kind: 'ignored', reason: 'group' };
  if (isBroadcastJid(info.Chat)) return { kind: 'ignored', reason: 'broadcast' };
  if (isNewsletterJid(info.Chat)) return { kind: 'ignored', reason: 'newsletter' };

  const senderJid = info.Sender ?? info.Chat;
  const waId = senderKey([info.Sender, info.SenderAlt, info.Chat]);
  if (!waId) return { kind: 'ignored', reason: 'no_sender' };

  const text = textOf(event.Message ?? undefined).slice(0, MAX_TEXT_LENGTH);
  const media = mediaOf(parsed.data);
  if (!text.trim() && !media) return { kind: 'ignored', reason: 'empty' };

  return {
    kind: 'message',
    message: {
      messageId: info.ID,
      waId,
      replyTo: info.Chat,
      senderJid,
      ...(info.PushName && { pushName: info.PushName }),
      text,
      timestamp: dateOf(info.Timestamp),
      ...(media && { media }),
    },
  };
}

function parseReceipt(body: unknown): InboundEvent {
  const parsed = wuzapiReceiptPayload.safeParse(body);
  if (!parsed.success) return { kind: 'ignored', reason: 'malformed' };
  const { event, state } = parsed.data;
  if (event.IsGroup || (event.Chat && isGroupJid(event.Chat))) return { kind: 'ignored', reason: 'group' };
  // `ReadSelf`: SIA's own linked device read something; says nothing about the student.
  const mapped = state === 'Read' ? 'read' : state === 'Delivered' ? 'delivered' : null;
  if (!mapped || event.MessageIDs.length === 0) return { kind: 'ignored', reason: 'unsupported_event' };
  return { kind: 'receipt', receipt: { messageIds: event.MessageIDs, state: mapped, at: dateOf(event.Timestamp) } };
}

/**
 * The sender's identity: phone digits from the first phone JID (`Sender`, or `SenderAlt` when
 * WhatsApp addresses the chat by LID), else the LID itself.
 */
function senderKey(candidates: (string | undefined)[]): string | null {
  for (const candidate of candidates) {
    const phone = phoneFromJid(candidate);
    if (phone) return phone;
  }
  for (const candidate of candidates) {
    const parts = candidate ? parseJid(candidate) : null;
    if (parts?.server === 'lid' && /^\d+$/.test(parts.user)) return `lid:${parts.user}`;
  }
  return null;
}

function textOf(message: z.infer<typeof messageSchema> | undefined): string {
  if (!message) return '';
  return (
    message.conversation ??
    message.extendedTextMessage?.text ??
    message.imageMessage?.caption ??
    message.videoMessage?.caption ??
    message.documentMessage?.caption ??
    ''
  );
}

function mediaOf(payload: z.infer<typeof wuzapiMessagePayload>): InboundMedia | undefined {
  if (!payload.base64) return undefined;
  const encoded = payload.base64.replace(/^data:[^,]*,/, '');
  const data = Buffer.from(encoded, 'base64');
  if (data.length === 0) return undefined;
  return {
    data,
    contentType: payload.mimeType ?? 'application/octet-stream',
    ...((payload.fileName ?? payload.event.Message?.documentMessage?.fileName) && {
      fileName: payload.fileName ?? payload.event.Message?.documentMessage?.fileName,
    }),
  };
}

function dateOf(value: string | undefined): Date {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date() : date;
}
