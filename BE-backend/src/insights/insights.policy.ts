import { Policy } from '@nestjs/authorization';
import { hasAnyRole, isAdmin, isSuperAdmin, type User } from '../users/user.types.js';

/**
 * Insights are aggregates only (counts and durations, never case content).
 * Admins run the platform; rights officers oversee case handling and already see the triage
 * queue case by case, so the aggregates tell them nothing new about any student.
 */
@Policy()
export class InsightsPolicy {
  view(user: User | null) {
    return isAdmin(user) || hasAnyRole(user, ['rights_officer']);
  }

  /** Small cells (under MIN_CELL_SIZE) are hidden from everyone else. */
  seeSmallCounts(user: User | null) {
    return isSuperAdmin(user);
  }
}
