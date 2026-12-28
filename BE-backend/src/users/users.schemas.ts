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

/** Staff invite: the account gets these roles (and provider) when the invitee accepts. */
export const createInviteSchema = z.strictObject({
  email,
  roles: createStaffSchema.shape.roles,
  /** Required for the `provider` role. */
  providerId: objectId.optional(),
});
export type CreateInviteInput = z.infer<typeof createInviteSchema>;

export const listInvitesSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().max(64).optional(),
});
export type ListInvitesQuery = z.infer<typeof listInvitesSchema>;

/** Public: the invitee chooses their name and password (same rules as account creation). */
export const acceptInviteSchema = z.strictObject({
  token: z.string().min(1).max(200),
  name: createStaffSchema.shape.displayName,
  password: newPassword,
});
export type AcceptInviteInput = z.infer<typeof acceptInviteSchema>;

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

