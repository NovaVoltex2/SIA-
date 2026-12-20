import type { Role } from './user.types.js';

/**
 * Staff invites (plan §7, Directory): an admin invites someone by email with the roles (and, for
 * provider staff, the provider) their account will get. The emailed link carries a single-use
 * token; only its SHA-256 is stored.
 */
export const INVITE_STATUSES = [
  'pending', // emailed, not accepted yet (may be past expiresAt until someone touches it)
  'accepted', // the account exists
  'revoked', // withdrawn by an admin
  'expired', // the link ran out before it was used
] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

export interface UserInvite {
  id: string;
  /** Lower-cased. */
  email: string;
  roles: Role[];
  providerId?: string;
  /** User id of the admin who sent (or last re-sent) it. */
  invitedBy: string;
  status: InviteStatus;
  expiresAt: Date;
  resentAt?: Date;
  acceptedAt?: Date;
  /** The account created from it. */
  acceptedUserId?: string;
  revokedAt?: Date;
  revokedBy?: string;
  createdAt: Date;
  updatedAt: Date;
}
