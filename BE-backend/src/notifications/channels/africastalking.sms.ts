import { PermanentDeliveryError } from './channel.types.js';
import type { SmsSender } from './sms.channel.js';

export interface AfricasTalkingOptions {
  username: string;
  apiKey: string;
  /** Registered sender id or short code; omitted uses the account default. */
  senderId?: string;
}

/** Recipient status codes that retrying can't fix (invalid number, sender id, blacklist, DND). */
const PERMANENT_CODES = new Set([402, 403, 404, 406, 409]);
/** 100 Processed, 101 Sent, 102 Queued. */
const SUCCESS_CODES = new Set([100, 101, 102]);

interface AtResponse {
  SMSMessageData?: {
    Message?: string;
    Recipients?: { statusCode?: number; status?: string; messageId?: string; number?: string }[];
  };
}

/**
 * Africa's Talking bulk SMS over its REST API (`POST /version1/messaging`, form-encoded,
 * `apiKey` header). The username `sandbox` talks to the sandbox API, which delivers to the
 * simulator only. No SDK: one `fetch` call (injectable for tests).
 */
export class AfricasTalkingSmsSender implements SmsSender {
  readonly configured = true;
  readonly endpoint: string;

  constructor(
    private readonly options: AfricasTalkingOptions,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    this.endpoint =
      options.username === 'sandbox'
        ? 'https://api.sandbox.africastalking.com/version1/messaging'
        : 'https://api.africastalking.com/version1/messaging';
  }

  async send(to: string, message: string, signal?: AbortSignal): Promise<{ messageId?: string }> {
    const body = new URLSearchParams({ username: this.options.username, to, message });
    if (this.options.senderId) body.set('from', this.options.senderId);

    const res = await this.fetchFn(this.endpoint, {
      method: 'POST',
      headers: {
        apiKey: this.options.apiKey,
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    });
    if (res.status === 401 || res.status === 403) {
      // Bad credentials: retrying won't help until someone fixes the keys.
      throw new PermanentDeliveryError(`Africa's Talking refused the credentials (HTTP ${res.status})`);
    }
    if (!res.ok) throw new Error(`Africa's Talking answered HTTP ${res.status}`);

    const data = (await res.json()) as AtResponse;
    const recipient = data.SMSMessageData?.Recipients?.[0];
    if (!recipient) {
      // E.g. "InvalidPhoneNumber" reported in Message with no recipients.
      throw new PermanentDeliveryError(`Africa's Talking sent nothing: ${data.SMSMessageData?.Message ?? 'no recipients'}`);
    }
    const code = recipient.statusCode ?? 0;
    if (SUCCESS_CODES.has(code)) return recipient.messageId ? { messageId: recipient.messageId } : {};
    const reason = `Africa's Talking status ${code} ${recipient.status ?? ''}`.trim();
    if (PERMANENT_CODES.has(code)) throw new PermanentDeliveryError(reason);
    throw new Error(reason);
  }
}
