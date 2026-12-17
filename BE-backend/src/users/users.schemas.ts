import { z } from 'zod';
import { email, newPassword } from '../auth/auth.schemas.js';
import { ROLES, USER_STATUSES } from './user.types.js';

export const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'must be a valid id');

const roles = z
  .array(z.enum(ROLES))
  .min(1)
  .max(ROLES.length)
  .transform((value) => [...new Set(value)]);

/** Staff and admin accounts, created by an admin with a temporary password. */
export const createStaffSchema = z.strictObject({
  email,
  password: newPassword,
  displayName: z.string().trim().min(2).max(100),
  roles: roles.refine((value) => !value.includes('student'), {
    message: 'students register themselves',
  }),
  /** Required for the `provider` role: the SIA Network provider they work for. */
  providerId: objectId.optional(),
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateUserSchema = z
  .strictObject({
    displayName: z.string().trim().min(2).max(100),
    roles,
    status: z.enum(USER_STATUSES),
    providerId: objectId,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const listUsersSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(64).optional(),
  role: z.enum(ROLES).optional(),
  status: z.enum(USER_STATUSES).optional(),
});
export type ListUsersQuery = z.infer<typeof listUsersSchema>;

