/**
 * Who can do what is decided by policies (users.policy.ts and later feature policies),
 * never by these names alone.
 * - student: asks for help, tracks their own requests.
 * - provider: staff of a support provider (department, counselling, NGO); sees referrals sent to their provider.
 * - rights_officer: human-rights resource person; a provider with wider case visibility.
 * - admin: institution administrator; manages the directory, knowledge and staff accounts.
 * - super_admin: platform owner; also manages admins.
 */
export const ROLES = [
  'student',
  'provider',
  'rights_officer',
  'admin',
  'super_admin',
] as const;
export type Role = (typeof ROLES)[number];

/** Roles an admin may grant. Granting `admin` or `super_admin` needs a super_admin. */
export const STAFF_ROLES = ['provider', 'rights_officer'] as const;
export const ADMIN_ROLES = ['admin', 'super_admin'] as const satisfies readonly Role[];

export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export interface StudentProfile {
  institution: string;
  matricule?: string;
  faculty?: string;
}

/**
 * The user as the rest of the app sees it: never carries the password hash.
 * `@CurrentUser()` and `AuthenticationContext` return this type.
 */
export interface User {
  id: string;
  email: string;
  displayName: string;
  roles: Role[];
  status: UserStatus;
  /** Support provider the staff member belongs to (SIA Network, Phase 2). */
  providerId?: string;
  student?: StudentProfile;
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export function hasAnyRole(
  user: Pick<User, 'roles'> | null | undefined,
  roles: readonly Role[],
): boolean {
  return !!user && user.roles.some((role) => roles.includes(role));
}

export const isAdmin = (user: Pick<User, 'roles'> | null | undefined) =>
  hasAnyRole(user, ADMIN_ROLES);
export const isSuperAdmin = (user: Pick<User, 'roles'> | null | undefined) =>
  hasAnyRole(user, ['super_admin']);
