import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import {
  WhatsAppChannel,
  WhatsAppDisabledError,
  WhatsAppGatewayError,
  WhatsAppSessionStateError,
  type OutboundMedia,
  type PairingQr,
  type ReadTarget,
  type SentMessage,
  type SessionStatus,
  type WhatsAppRecipient,
} from '../whatsapp.channel.js';

const TIMEOUT_MS = 15_000;
/** WuzAPI's /chat/send/image takes PNG or JPEG only; other media go as documents. */
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);

/** WuzAPI wraps every answer: `{ code, success, data }` or `{ code, success: false, error }`. */
interface WuzapiEnvelope<T> {
  code?: number;
  success?: boolean;
  data?: T;
  error?: string;
}

/**
 * The MVP adapter: WuzAPI's REST API over `fetch`, authenticated with the SIA user's token in
 * the `Token` header (`authalice` in WuzAPI's handlers.go; API.md's mention of `Authorization`
 * applies to admin routes only). Endpoints and bodies per WuzAPI v1.1.2 API.md and handlers.go:
 * `POST /chat/send/text` `{Phone, Body}` → `data.Id`; `/chat/send/image` `{Phone, Image,
 * Caption}`; `/chat/send/document` `{Phone, Document, FileName, MimeType}` (base64 data URLs);
 * `/chat/markread` `{Id[], ChatPhone, SenderPhone}`; `/chat/presence` `{Phone, State}`;
 * `GET /session/status` → `data.connected`, `data.loggedIn`.
 * `Phone` accepts digits or a full JID (WuzAPI parseJID).
 * Re-pairing, from v1.1.2 handlers.go (source-derived, not yet checked against a live gateway):
 * `POST /session/connect` `{Subscribe[], Immediate}` (409 "already connected"); `GET /session/qr`
 * → `data.QRCode` (a `data:image/png;base64,…` URL; 500 "not connected", "already logged in",
 * "no session"); `POST /session/logout` → `data.Details` (500 "…not logged in", "…not connected",
 * "no session").
 */
@Injectable()
export class WuzapiWhatsAppChannel extends WhatsAppChannel {
  readonly provider = 'wuzapi';
  readonly enabled: boolean;
  private readonly logger = new Logger('WhatsApp');
  private readonly baseUrl?: string;
  private readonly token?: string;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.baseUrl = config.get('WUZAPI_URL', { infer: true })?.replace(/\/+$/, '');
    this.token = config.get('WUZAPI_USER_TOKEN', { infer: true });
    this.enabled = !!(this.baseUrl && this.token);
    if (!this.enabled) {
      this.logger.log('WhatsApp channel disabled: set WUZAPI_URL and WUZAPI_USER_TOKEN to enable it');
    }
  }

  async sendText(to: WhatsAppRecipient, text: string): Promise<SentMessage> {
    const data = await this.call<{ Id?: string }>('POST', '/chat/send/text', { Phone: phoneParam(to), Body: text });
    return { messageId: requireId(data) };
  }

  async sendMedia(to: WhatsAppRecipient, media: OutboundMedia): Promise<SentMessage> {
    const dataUrl = `data:${media.contentType};base64,${media.data.toString('base64')}`;
    const data = IMAGE_TYPES.has(media.contentType)
      ? await this.call<{ Id?: string }>('POST', '/chat/send/image', {
          Phone: phoneParam(to),
          Image: dataUrl,
          ...(media.caption && { Caption: media.caption }),
        })
      : await this.call<{ Id?: string }>('POST', '/chat/send/document', {
          Phone: phoneParam(to),
          Document: dataUrl,
          FileName: media.fileName ?? 'document',
          MimeType: media.contentType,
          ...(media.caption && { Caption: media.caption }),
        });
    return { messageId: requireId(data) };
  }

  async markRead(target: ReadTarget): Promise<void> {
    await this.call('POST', '/chat/markread', {
      Id: [target.messageId],
      ChatPhone: target.chat,
      SenderPhone: target.sender,
    });
  }

  async setTyping(to: WhatsAppRecipient, state: 'composing' | 'paused'): Promise<void> {
    await this.call('POST', '/chat/presence', { Phone: phoneParam(to), State: state, Media: '' });
  }

  async sessionStatus(): Promise<SessionStatus> {
    const data = await this.call<Record<string, unknown>>('GET', '/session/status');
    // Lower-case since WuzAPI v1.x; older builds answered Connected / LoggedIn.
    return {
      connected: Boolean(data?.connected ?? data?.Connected),
      loggedIn: Boolean(data?.loggedIn ?? data?.LoggedIn),
    };
  }

  async connect(): Promise<void> {
    try {
      // The events SIA handles (plan §3); Immediate: answer without WuzAPI's 10 s wait.
      await this.call('POST', '/session/connect', { Subscribe: ['Message', 'ReadReceipt'], Immediate: true });
    } catch (error) {
      if (error instanceof WhatsAppGatewayError && /already connected/i.test(error.message)) return;
      throw error;
    }
  }

  async pairingQr(): Promise<PairingQr> {
    let data: Record<string, unknown> | undefined;
    try {
      data = await this.call<Record<string, unknown>>('GET', '/session/qr');
    } catch (error) {
      throw sessionStateError(error);
    }
    const image = typeof data?.QRCode === 'string' ? data.QRCode : '';
    if (!image) {
      throw new WhatsAppSessionStateError('qr_not_ready', 'The gateway has no QR code yet: try again in a few seconds');
    }
    return { image };
  }

  async logout(): Promise<void> {
    try {
      await this.call('POST', '/session/logout');
    } catch (error) {
      throw sessionStateError(error);
    }
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T | undefined> {
    if (!this.enabled) throw new WhatsAppDisabledError();
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Token: this.token!,
          Accept: 'application/json',
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new WhatsAppGatewayError(`WuzAPI ${path} unreachable: ${(error as Error).name}`);
    }
    let envelope: WuzapiEnvelope<T> = {};
    try {
      envelope = (await response.json()) as WuzapiEnvelope<T>;
    } catch {
      // Not JSON: reported below by status.
    }
    if (!response.ok || envelope.success === false) {
      // WuzAPI's error strings describe the failure, never the message content.
      const reason = typeof envelope.error === 'string' ? envelope.error.slice(0, 200) : response.statusText;
      throw new WhatsAppGatewayError(`WuzAPI ${path} answered ${response.status}: ${reason}`, response.status);
    }
    return envelope.data;
  }
}

/** WuzAPI answers 500 with these words when the session isn't in the right state. */
function sessionStateError(error: unknown): unknown {
  if (!(error instanceof WhatsAppGatewayError)) return error;
  if (/already logged in/i.test(error.message)) {
    return new WhatsAppSessionStateError('already_logged_in', 'The number is already paired');
  }
  if (/not logged in/i.test(error.message)) {
    return new WhatsAppSessionStateError('not_logged_in', 'The number is not paired');
  }
  if (/not connected|no session/i.test(error.message)) {
    return new WhatsAppSessionStateError('not_connected', 'The gateway is not connected: connect first');
  }
  return error;
}

/** `+237…` → `237…`; JIDs unchanged. */
function phoneParam(to: string): string {
  return to.includes('@') ? to : to.replace(/^\+/, '');
}

function requireId(data: { Id?: string } | undefined): string {
  if (!data?.Id) throw new WhatsAppGatewayError('WuzAPI accepted the message but returned no id');
  return data.Id;
}
