import { z } from 'zod';
import { objectId } from '../users/users.schemas.js';
import { CHANNELS, LANGUAGES, TEMPLATE_KEYS } from './notification.types.js';

export const inboxQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: objectId.optional(),
  /** `true`: unread only. */
  unread: z.stringbool().optional(),
});
export type InboxQuery = z.infer<typeof inboxQuerySchema>;

const channels = z
  .array(z.enum(CHANNELS))
  .max(CHANNELS.length)
  .transform((value) => [...new Set(value)]);

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time such as 22:00');

const timeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'must be an IANA time zone such as Africa/Douala');

/** The whole preferences document (PUT replaces it). In-app is always on, whatever is chosen. */
export const prefsSchema = z.strictObject({
  language: z.enum(LANGUAGES).default('en'),
  defaultChannels: channels.default(['in_app', 'email']),
  events: z.partialRecord(z.enum(TEMPLATE_KEYS), channels).default({}),
  quietHours: z
    .strictObject({ start: hhmm, end: hhmm, timeZone: timeZone.default('Africa/Douala') })
    .refine((value) => value.start !== value.end, { message: 'start and end must differ' })
    .nullable()
    .default(null),
  /** E.164, e.g. +237650000000. Needed for SMS. */
  phone: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, 'must be an international number such as +237650000000')
    .nullable()
    .default(null),
});
export type PrefsInput = z.infer<typeof prefsSchema>;
