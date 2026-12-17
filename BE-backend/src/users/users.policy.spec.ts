import { UserPolicy } from './users.policy.js';
import type { Role, User } from './user.types.js';

let seq = 0;
const user = (...roles: Role[]): User => ({
  id: `u${seq++}`,
  email: `u${seq}@example.edu`,
  displayName: 'Test',
  roles,
  status: 'active',
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe('UserPolicy', () => {
  const policy = new UserPolicy();

  describe('manage', () => {
    it('allows admins and super_admins only', () => {
      expect(policy.manage(user('admin'))).toBe(true);
      expect(policy.manage(user('super_admin'))).toBe(true);
      expect(policy.manage(user('provider', 'rights_officer'))).toBe(false);
      expect(policy.manage(user('student'))).toBe(false);
      expect(policy.manage(null)).toBe(false);
    });
  });

  describe('grant', () => {
    it('lets an admin grant staff roles only', () => {
      const admin = user('admin');
      expect(policy.grant(admin, ['provider', 'rights_officer'])).toBe(true);
      expect(policy.grant(admin, ['admin'])).toBe(false);
      expect(policy.grant(admin, ['provider', 'super_admin'])).toBe(false);
    });

    it('lets a super_admin grant any role', () => {
      expect(policy.grant(user('super_admin'), ['admin', 'super_admin'])).toBe(true);
    });

    it('refuses non-admins', () => {
      expect(policy.grant(user('rights_officer'), ['provider'])).toBe(false);
    });
  });

  describe('change', () => {
    it('never allows changing your own account', () => {
      const superAdmin = user('super_admin');
      expect(policy.change(superAdmin, superAdmin)).toBe(false);
    });

    it('lets an admin change staff and students, not other admins', () => {
      const admin = user('admin');
      expect(policy.change(admin, user('provider'))).toBe(true);
      expect(policy.change(admin, user('student'))).toBe(true);
      expect(policy.change(admin, user('admin'))).toBe(false);
      expect(policy.change(admin, user('super_admin'))).toBe(false);
    });

    it('lets a super_admin change admins', () => {
      expect(policy.change(user('super_admin'), user('admin'))).toBe(true);
    });
  });
});
