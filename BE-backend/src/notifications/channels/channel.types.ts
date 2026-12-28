import type { ExternalChannel, Language, Notification } from '../notification.types.js';

/** Who a row is delivered to, loaded by the worker when it delivers (never stored on the row). */
export interface Recipient {
  userId: string;
  email: string;
  language: Language;
  phone?: string;
}

export type DeliveryOutcome =
  | { status: 'sent'; providerMessageId?: string }
  /** The channel can't reach this user (not configured, no phone…): final, not retried. */
  | { status: 'skipped'; reason: string }
  /**
   * Not now (e.g. the WhatsApp rate limit): the row stays pending until `until`, the attempt
   * isn't counted, and the sweeper enqueues it again once it is due.
   */
  | { status: 'deferred'; until: Date; reason: string };

/** Retrying won't help (invalid number, rejected sender): the row is marked `failed` at once. */
export class PermanentDeliveryError extends Error {
  override name = 'PermanentDeliveryError';
}

/**
 * A way out of the platform. Throw to retry later (the message returns to the queue);
 * throw `PermanentDeliveryError` to give up.
 */
export interface NotificationChannel {
  readonly channel: ExternalChannel;
  deliver(notification: Notification, to: Recipient, signal: AbortSignal): Promise<DeliveryOutcome>;
}

/** Injection token for the list of channels the delivery service uses. */
export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');
