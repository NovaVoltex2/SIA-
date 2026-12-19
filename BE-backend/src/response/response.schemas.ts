import { z } from 'zod';
import { slug } from '../network/network.schemas.js';
import { URGENCIES } from '../network/network.types.js';
import { objectId } from '../users/users.schemas.js';
import {
  CASE_NOTE_TYPES,
  CONSENT_SCOPES,
  REFERRAL_STATUSES,
  REQUEST_STATUSES,
} from './response.types.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const note = text(500);

export const requestRef = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^SIA-\d{4}-\d{6}$/, 'must be a request reference such as SIA-2026-000123');

const scopes = z
  .array(z.enum(CONSENT_SCOPES))
  .min(1)
  .max(CONSENT_SCOPES.length)
  .transform((value) => [...new Set(value)]);

export const consentSchema = z.strictObject({ scopes });
export type ConsentInput = z.infer<typeof consentSchema>;

/**
 * A student's request. With `providerId` (chosen in the directory) a referral is proposed at
 * once; with `consent` too, it is sent straight away.
 */
export const createRequestSchema = z
  .strictObject({
    category: slug,
    title: text(150),
    description: text(5000),
    urgency: z.enum(URGENCIES).optional(),
    providerId: objectId.optional(),
    consent: consentSchema.optional(),
  })
  .refine((value) => !value.consent || value.providerId, {
    message: 'consent needs a providerId to share with',
    path: ['consent'],
  });
export type CreateRequestInput = z.infer<typeof createRequestSchema>;

export const noteOnlySchema = z.strictObject({ note: note.optional() });
export type NoteOnlyInput = z.infer<typeof noteOnlySchema>;

export const requiredNoteSchema = z.strictObject({ note });
export type RequiredNoteInput = z.infer<typeof requiredNoteSchema>;

export const triageSchema = z.strictObject({
  category: slug.optional(),
  urgency: z.enum(URGENCIES).optional(),
  note: note.optional(),
});
export type TriageInput = z.infer<typeof triageSchema>;

export const referSchema = z.strictObject({ providerId: objectId, note: note.optional() });
export type ReferInput = z.infer<typeof referSchema>;

export const requestInfoSchema = z.strictObject({ message: text(2000) });
export type RequestInfoInput = z.infer<typeof requestInfoSchema>;

export const redirectSchema = z.strictObject({ providerId: objectId, note });
export type RedirectInput = z.infer<typeof redirectSchema>;

/** What a provider may set on a case it handles. */
export const portalStatusSchema = z.strictObject({
  status: z.enum(['resolved', 'in_progress']),
  note: note.optional(),
});
export type PortalStatusInput = z.infer<typeof portalStatusSchema>;

export const caseNoteSchema = z.strictObject({
  type: z.enum(CASE_NOTE_TYPES).default('note'),
  body: text(5000),
});
export type CaseNoteInput = z.infer<typeof caseNoteSchema>;

export const messageSchema = z.strictObject({ body: text(2000) });
export type MessageInput = z.infer<typeof messageSchema>;

const paging = {
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: objectId.optional(),
};

export const studentRequestsQuerySchema = z.object({
  ...paging,
  status: z.enum(REQUEST_STATUSES).optional(),
});
export type StudentRequestsQuery = z.infer<typeof studentRequestsQuerySchema>;

export const triageQuerySchema = z.object({
  ...paging,
  status: z.enum(REQUEST_STATUSES).optional(),
  category: slug.optional(),
  urgency: z.enum(URGENCIES).optional(),
});
export type TriageQuery = z.infer<typeof triageQuerySchema>;

export const portalReferralsQuerySchema = z.object({
  ...paging,
  status: z.enum(REFERRAL_STATUSES).optional(),
});
export type PortalReferralsQuery = z.infer<typeof portalReferralsQuerySchema>;
