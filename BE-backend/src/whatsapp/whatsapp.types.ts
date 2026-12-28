/**
 * WhatsApp (SIA Connect). Students write to SIA's WhatsApp number; the gateway (WuzAPI for the
 * MVP, Meta's Cloud API after Phase 7) posts each event to `POST /api/v1/webhooks/whatsapp`.
 * Everything outside `wuzapi/` is provider-neutral: a new provider adds an adapter for
 * `WhatsAppChannel` and a webhook parser that yields `InboundEvent`s.
 */
import { ATTACHMENT_CONTENT_TYPES, MAX_ATTACHMENT_BYTES } from '../files/files.types.js';

export const WHATSAPP_WEBHOOK_PATH = '/api/v1/webhooks/whatsapp';

/** Media a student may send: the same allow-list and size limit as request attachments. */
export const WHATSAPP_MEDIA_TYPES = ATTACHMENT_CONTENT_TYPES;
export const MAX_WHATSAPP_MEDIA_BYTES = MAX_ATTACHMENT_BYTES;
/**
 * Largest webhook body accepted: base64 media is 4/3 of its size, plus the event itself.
 * Every other route keeps the global 100 kB limit.
 */
export const MAX_WEBHOOK_BODY_BYTES = Math.ceil((MAX_WHATSAPP_MEDIA_BYTES * 4) / 3) + 1024 * 1024;
/** Longest text kept from one message (WhatsApp allows 65,536 characters). */
export const MAX_TEXT_LENGTH = 4096;

/** A message as the provider delivered it, after parsing and filtering. */
export interface InboundMessage {
  /** The provider's message id: the de-duplication key. */
  messageId: string;
  /**
   * Who wrote: international phone digits (`237677123456`) when the gateway gives a phone JID,
   * otherwise the opaque linked-device id (`lid:123…`). The key a student's link is stored under.
   */
  waId: string;
  /** Where replies go: the chat's full JID, as the gateway gave it. */
  replyTo: string;
  /** The sender's JID, for read receipts. */
  senderJid: string;
  /** The display name the sender set (never stored; may be shown in logs at debug only). */
  pushName?: string;
  text: string;
  timestamp: Date;
  media?: InboundMedia;
}

export interface InboundMedia {
  data: Buffer;
  /** As the gateway sniffed it. Checked again against the bytes before storing. */
  contentType: string;
  fileName?: string;
}

export interface InboundReceipt {
  messageIds: string[];
  state: 'delivered' | 'read';
  at: Date;
}

/** Why an event was dropped without storing anything. */
export type IgnoreReason =
  | 'unsupported_event'
  | 'from_me'
  | 'group'
  | 'broadcast'
  | 'newsletter'
  | 'no_sender'
  | 'empty'
  | 'malformed';

export type InboundEvent =
  | { kind: 'message'; message: InboundMessage }
  | { kind: 'receipt'; receipt: InboundReceipt }
  | { kind: 'ignored'; reason: IgnoreReason };

export const WHATSAPP_DIRECTIONS = ['inbound', 'outbound'] as const;
export type WhatsAppDirection = (typeof WHATSAPP_DIRECTIONS)[number];

export const WHATSAPP_MESSAGE_STATUSES = [
  // inbound
  'received', // stored, waiting for processing
  'processing', // claimed by a worker (a stale claim is taken over: CLAIM_STALE_MS)
  'processed', // answered
  'failed', // processing threw; see the logs
  // outbound
  'sent',
  'delivered',
  'read',
  'send_failed',
] as const;
export type WhatsAppMessageStatus = (typeof WHATSAPP_MESSAGE_STATUSES)[number];

/** What an outbound message was: replies from the handler, or SIA's own fixed texts. */
export const OUTBOUND_KINDS = ['reply', 'onboarding', 'link_result', 'notification'] as const;
export type OutboundKind = (typeof OUTBOUND_KINDS)[number];

export interface StoredMedia {
  /** `whatsapp/<uuid>` in the documents bucket; absent when the media was refused. */
  objectKey?: string;
  contentType: string;
  size: number;
  status: 'stored' | 'rejected';
  /** Fixed wording, never content. */
  rejectedReason?: string;
}

export interface WhatsAppMessage {
  id: string;
  direction: WhatsAppDirection;
  /** Provider message id (inbound always; outbound once the gateway accepted it). */
  waMessageId: string;
  waId: string;
  /** The chat's JID (replies, receipts). */
  chatJid: string;
  senderJid?: string;
  studentId?: string;
  /** Decrypted on read. */
  text: string;
  media?: StoredMedia;
  kind?: OutboundKind;
  status: WhatsAppMessageStatus;
  sentAt: Date;
  deliveredAt?: Date;
  readAt?: Date;
  processedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

/** A `processing` claim older than this is considered abandoned (crashed worker). */
export const CLAIM_STALE_MS = 5 * 60 * 1000;
/** Queue job type (on the `jobs` queue) that processes one stored inbound message. */
export const WHATSAPP_INBOUND_JOB = 'whatsapp.inbound';
/**
 * The sweeper re-enqueues an unprocessed inbound message at most this many times (its first
 * `whatsapp.inbound` job was never sent, or was lost); after that it is marked `failed`.
 */
export const MAX_INBOUND_SWEEPS = 3;
/** Inbound messages the sweeper looks at per run. */
export const INBOUND_SWEEP_BATCH = 100;

/** Outbound rate-limit window: counters are per recipient and global, per minute. */
export const RATE_WINDOW_MS = 60_000;

/** Linking a number to a web account: codes the student asks for in the web app. */
export const LINK_CODE_LENGTH = 6;
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
/** Wrong `LINK` codes a number may send per window before further attempts are refused. */
export const MAX_LINK_FAILURES = 5;
export const LINK_FAILURE_WINDOW_MS = 60 * 60 * 1000;
/** An unknown number gets the onboarding text at most this often. */
export const ONBOARDING_REPEAT_MS = 60 * 60 * 1000;

/**
 * Events (EventEmitter2) for the audit log and, later, notifications. Ids only: never the
 * text, the phone number or the code.
 */
export const WhatsAppEvents = {
  messageReceived: 'whatsapp.message_received',
  messageSent: 'whatsapp.message_sent',
  sendFailed: 'whatsapp.send_failed',
  numberLinked: 'whatsapp.number_linked',
  linkFailed: 'whatsapp.link_failed',
  linkCodeIssued: 'whatsapp.link_code_issued',
  sessionLost: 'whatsapp.session_lost',
  sessionRestored: 'whatsapp.session_restored',
  numberUnlinked: 'whatsapp.number_unlinked',
} as const;

export interface WhatsAppMessageEventPayload {
  /** Our record id (`whatsapp_messages._id`), never the provider id or the number. */
  messageId: string;
  studentId?: string;
  kind?: OutboundKind;
  hasMedia?: boolean;
}

export interface WhatsAppLinkEventPayload {
  /** The student whose account was linked (or who asked for a code). */
  userId?: string;
  /** For failures: why, as a fixed word. */
  reason?: 'invalid_code' | 'rate_limited';
}

export interface WhatsAppSessionRestoredPayload {
  at: Date;
}

export interface WhatsAppSessionLostPayload {
  /** False: the gateway didn't answer at all. */
  reachable: boolean;
  connected: boolean;
  loggedIn: boolean;
  at: Date;
}
