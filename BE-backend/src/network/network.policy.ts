import { Policy } from '@nestjs/authorization';
import { hasAnyRole, isAdmin, STAFF_ROLES, type User } from '../users/user.types.js';
import type { Provider } from './network.types.js';

/** Who may manage the directory and who may edit a provider's listing. */
@Policy()
export class NetworkPolicy {
  /** Admin area: categories, providers, verification. */
  manage(user: User | null) {
    return isAdmin(user);
  }

  /** Provider portal: staff linked to a provider. */
  portal(user: User | null) {
    return hasAnyRole(user, STAFF_ROLES) && !!user?.providerId;
  }

  /** Editing a listing and its services: admins, or that provider's own staff (not once archived). */
  edit(user: User, provider: Provider) {
    if (isAdmin(user)) return true;
    return this.portal(user) && user.providerId === provider.id && !provider.archivedAt;
  }
}
