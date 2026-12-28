/**
 * The provider-neutral WhatsApp channel. Shaped after Meta's Cloud API (send by recipient,
 * mark one message read, typing indicator) so Phase 7 adds a `CloudApiWhatsAppChannel` and
 * changes configuration only; WuzAPI-specific details stay in `wuzapi/`.
 *
 * Inject it as `WhatsAppChannel` (abstract class = DI token). Other modules (notifications)
 * use `sendText`/`sendMedia`; check `enabled` first, since the channel is optional.
 */

/**
 * A recipient: international phone digits (`237677123456`, with or without `+`), or the full
 * JID an inbound message came from (preferred for replies: it keeps LID chats working).
 */
export type WhatsAppRecipient = string;

export interface SentMessage {
  /** The provider's id for the message: read receipts refer to it. */
  messageId: string;
}

export interface OutboundMedia {
  data: Buffer;
  contentType: string;
  /** Shown to the recipient for documents. */
  fileName?: string;
  caption?: string;
}

export interface ReadTarget {
  messageId: string;
  /** The chat's JID (`InboundMessage.replyTo`). */
  chat: string;
  /** The sender's JID (`InboundMessage.senderJid`). */
  sender: string;
}

export interface SessionStatus {
  /** The gateway is connected to WhatsApp's servers. */
  connected: boolean;
  /** The number is paired and usable. False means it must be re-paired by QR. */
  loggedIn: boolean;
}

/** What pairing needs next, for the admin re-pair routes. */
export interface PairingQr {
  /** A `data:image/png;base64,…` URL to show and scan from the phone (WhatsApp → Linked devices). */
  image: string;
}

/**
 * The session is in a state the action doesn't apply to (already paired, not connected…).
 * `reason` is a fixed word for the API answer.
 */
export class WhatsAppSessionStateError extends Error {
  constructor(
    readonly reason: 'already_logged_in' | 'not_connected' | 'not_logged_in' | 'qr_not_ready',
    message: string,
  ) {
    super(message);
    this.name = 'WhatsAppSessionStateError';
  }
}

/** The channel isn't configured: nothing was sent. */
export class WhatsAppDisabledError extends Error {
  constructor() {
    super('The WhatsApp channel is not configured');
    this.name = 'WhatsAppDisabledError';
  }
}

/** The gateway refused or didn't answer. The message is safe to log (no content). */
export class WhatsAppGatewayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'WhatsAppGatewayError';
  }
}

export abstract class WhatsAppChannel {
  /** Which adapter this is (`wuzapi`, later `cloud_api`), for logs and the admin status. */
  abstract readonly provider: string;
  /** False when not configured: every call then throws `WhatsAppDisabledError`. */
  abstract readonly enabled: boolean;

  abstract sendText(to: WhatsAppRecipient, text: string): Promise<SentMessage>;
  /** Images (JPEG, PNG) go as images; anything else as a document. */
  abstract sendMedia(to: WhatsAppRecipient, media: OutboundMedia): Promise<SentMessage>;
  /** Blue ticks on a received message. */
  abstract markRead(target: ReadTarget): Promise<void>;
  /** Shows "typing…" in the chat until a message is sent or `paused`. */
  abstract setTyping(to: WhatsAppRecipient, state: 'composing' | 'paused'): Promise<void>;
  abstract sessionStatus(): Promise<SessionStatus>;

  // Re-pairing (admin routes). A Cloud API adapter has no QR session: it would throw
  // `WhatsAppSessionStateError` or a gateway error from these.
  /** Connects the gateway to WhatsApp (already connected counts as success). */
  abstract connect(): Promise<void>;
  /** The QR to pair the number; only while connected and not logged in. */
  abstract pairingQr(): Promise<PairingQr>;
  /** Unpairs the number (a new QR pairing is then needed). */
  abstract logout(): Promise<void>;
}
