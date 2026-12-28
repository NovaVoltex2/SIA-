import { z } from 'zod';
import { objectId } from '../users/users.schemas.js';
import { AUDIT_OUTCOMES } from './audit.types.js';

const label = z.string().trim().min(1).max(100);
/** An ISO date (`2026-12-01`, midnight UTC) or date-time with offset. Strings in, Dates out (OpenAPI-friendly). */
const instant = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform((value) => new Date(value));

export const auditLogsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: objectId.optional(),
    actorId: label.optional(),
    action: z
      .string()
      .trim()
      .regex(/^[a-z_]+(\.[a-z_]+)+$/, 'must be a dotted action such as request.viewed')
      .optional(),
    resourceType: label.optional(),
    resourceId: label.optional(),
    caseRef: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^SIA-\d{4}-\d{6}$/, 'must be a request reference such as SIA-2026-000123')
      .optional(),
    outcome: z.enum(AUDIT_OUTCOMES).optional(),
    from: instant.optional(),
    to: instant.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: 'from must not be after to',
    path: ['from'],
  });
export type AuditLogsQuery = z.infer<typeof auditLogsQuerySchema>;
