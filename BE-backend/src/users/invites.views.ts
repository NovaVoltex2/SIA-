import { isInviteExpired } from './invite-token.js';
import type { UserInvite } from './invite.types.js';

/**
 * What admins see of an invite. Never the token or its hash. A pending invite past its expiry
 * shows as `expired` (resend renews it).
 */
export function inviteView(invite: UserInvite, now = new Date()) {
  return {
    id: invite.id,
    email: invite.email,
    roles: invite.roles,
    ...(invite.providerId && { providerId: invite.providerId }),
    status: invite.status === 'pending' && isInviteExpired(invite, now) ? 'expired' : invite.status,
    invitedBy: invite.invitedBy,
    expiresAt: invite.expiresAt,
    ...(invite.resentAt && { resentAt: invite.resentAt }),
    createdAt: invite.createdAt,
  };
}
