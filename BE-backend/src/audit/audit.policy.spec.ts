import type { Role, User } from '../users/user.types.js';
import { AuditPolicy } from './audit.policy.js';

const user = (...roles: Role[]): User => ({
  id: 'u1',
  email: 'u1@example.edu',
  displayName: 'Test',
  roles,
  status: 'active',
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe('AuditPolicy', () => {
  it('lets only super_admins read the audit trail', () => {
    const policy = new AuditPolicy();
    expect(policy.read(user('super_admin'))).toBe(true);
    expect(policy.read(user('admin'))).toBe(false);
    expect(policy.read(user('rights_officer', 'provider'))).toBe(false);
    expect(policy.read(user('student'))).toBe(false);
    expect(policy.read(null)).toBe(false);
  });
});
