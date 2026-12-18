import type { Role, User } from '../users/user.types.js';
import { InsightsPolicy } from './insights.policy.js';

const user = (roles: Role[], providerId?: string): User => ({
  id: 'u1',
  email: 'u1@example.edu',
  displayName: 'Test',
  roles,
  status: 'active',
  ...(providerId && { providerId }),
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe('InsightsPolicy', () => {
  const policy = new InsightsPolicy();

  it('opens the reports to admins and rights officers only', () => {
    expect(policy.view(user(['admin']))).toBe(true);
    expect(policy.view(user(['super_admin']))).toBe(true);
    expect(policy.view(user(['rights_officer']))).toBe(true);
    expect(policy.view(user(['provider'], 'p1'))).toBe(false);
    expect(policy.view(user(['student']))).toBe(false);
    expect(policy.view(null)).toBe(false);
  });

  it('shows small counts to super admins only', () => {
    expect(policy.seeSmallCounts(user(['super_admin']))).toBe(true);
    expect(policy.seeSmallCounts(user(['admin']))).toBe(false);
    expect(policy.seeSmallCounts(user(['rights_officer']))).toBe(false);
  });
});
