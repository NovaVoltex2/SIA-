import { z } from 'zod';
import { MAX_NOTE_LENGTH } from './follow-up.types.js';

/**
 * A custom check-in set by staff. `dueAt` must be in the future and at most
 * MAX_CUSTOM_DUE_DAYS ahead (checked by the service against its clock). The note is for staff
 * only, short and factual: it is never sent to the student or the provider.
 */
export const createFollowUpSchema = z.strictObject({
  dueAt: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  audience: z.enum(['student', 'provider']),
  note: z.string().trim().min(1).max(MAX_NOTE_LENGTH).optional(),
});
export type CreateFollowUpInput = z.infer<typeof createFollowUpSchema>;
