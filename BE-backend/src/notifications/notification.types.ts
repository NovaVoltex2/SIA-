
/**
 * SIA notifications (plan §5.4). A domain event becomes one `notifications` row per channel the
 * recipient wants; in-app rows are the inbox, the others are delivery records handled by the
 * worker through SQS. Rows carry the request ref and nothing else about the case: templates
 * say "you have an update on SIA-2026-000123, sign in to view", never what it is about.
 */

export const CHANNELS = ['in_app', 'email', 'sms', 'whatsapp'] as const;
export type Channel = (typeof CHANNELS)[number];
/** Channels delivered by the worker (everything but in-app). */
export type ExternalChannel = Exclude<Channel, 'in_app'>;

export const PRIORITIES = ['low', 'normal', 'high', 'critical'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const NOTIFICATION_STATUSES = [
  'pending', // waiting for the worker (or for quiet hours to end: `notBefore`)
  'sent',
  'failed', // gave up after MAX_ATTEMPTS, or a permanent error
  'skipped', // the channel can't reach this user: not configured (SMS keys), no phone number…
] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** Attempts per row before it is marked `failed` (SQS moves the message to the DLQ at 5 too). */
export const MAX_ATTEMPTS = 5;

export const LANGUAGES = ['en', 'fr'] as const;
export type Language = (typeof LANGUAGES)[number];

/** What a notification is about: one template per key and language (templates.ts). */
export const TEMPLATE_KEYS = [
  'referral.consent_needed', // student: a provider was proposed, consent needed
  'referral.sent', // provider staff: a new referral
  'referral.accepted', // student
  'referral.info_requested', // student
  'referral.declined', // student
  'referral.redirected', // student
  'request.resolved', // student
  'request.escalated', // rights officers: an emergency
  'message.new', // the other side of a referral thread
  // Follow-ups (src/follow-ups), sent by the worker when they fall due.
  'follow_up.consent_reminder', // student: consent still needed
  'follow_up.info_reminder', // student: the provider still waits for information
  'follow_up.provider_reminder', // provider staff: a referral not yet accepted
  'follow_up.referral_sla', // rights officers and admins: a referral not accepted in time
  'follow_up.stale_case', // provider staff: a case in progress with no update
  'follow_up.resolved_check_in', // student: is the issue solved?
  'follow_up.check_in', // student: a check-in (staff or assistant)
  'follow_up.provider_check_in', // provider staff: a check-in set by staff
  // Operations (no request): admins and super admins.
  'whatsapp.session_lost', // SIA's WhatsApp number must be paired again
  'whatsapp.session_restored', // it works again
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

/**
 * Templates about the platform rather than a request: they carry no ref (`data.ref` is empty)
 * and interpolate nothing at all.
 */
export const SYSTEM_TEMPLATE_KEYS = ['whatsapp.session_lost', 'whatsapp.session_restored'] as const satisfies readonly TemplateKey[];

export function isSystemTemplate(key: TemplateKey): boolean {
  return (SYSTEM_TEMPLATE_KEYS as readonly TemplateKey[]).includes(key);
}

/**
 * The only data a notification may carry: the request reference (empty for system templates).
 * Adding a field here means checking that it is safe on a lock screen, in an inbox preview and
 * in an SMS log.
 */
export interface NotificationData {
  ref: string;
}

export interface Notification {
  id: string;
  userId: string;
  channel: Channel;
  templateKey: TemplateKey;
  data: NotificationData;
  priority: Priority;
  status: NotificationStatus;
  attempts: number;
  readAt?: Date;
  sentAt?: Date;
  lastError?: string;
  /** Not delivered before this (quiet hours). */
  notBefore?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface QuietHours {
  /** Local `HH:MM`, start inclusive and end exclusive; may wrap midnight (22:00–07:00). */
  start: string;
  end: string;
  /** IANA zone; Cameroon is `Africa/Douala` (UTC+1, no DST). */
  timeZone: string;
}

export interface NotificationPrefs {
  userId: string;
  language: Language;
  /** Channels for events without their own choice. In-app is always added. */
  defaultChannels: Channel[];
  /** Per-event choices, overriding `defaultChannels`. */
  events: Partial<Record<TemplateKey, Channel[]>>;
  quietHours?: QuietHours;
  /** E.164 number for SMS (and WhatsApp later). */
  phone?: string;
}

export const DEFAULT_CHANNELS: Channel[] = ['in_app', 'email'];

export function defaultPrefs(userId: string): NotificationPrefs {
  return { userId, language: 'en', defaultChannels: [...DEFAULT_CHANNELS], events: {} };
}

export function priorityFromUrgency(urgency: string | undefined): Priority {
  switch (urgency) {
    case 'low':
      return 'low';
    case 'high':
      return 'high';
    case 'critical':
      return 'critical';
    default:
      return 'normal';
  }
}
