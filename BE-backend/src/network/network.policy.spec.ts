import type { Role, User } from '../users/user.types.js';
import { NetworkPolicy } from './network.policy.js';
import type { Provider } from './network.types.js';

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

const provider = (id: string, archived = false): Provider => ({
  id,
  name: 'P',
  type: 'counselling',
  categories: [],
  locations: [],
  contact: {},
  services: [],
  verification: { status: 'verified' },
  active: true,
  acceptingReferrals: true,
  ...(archived && { archivedAt: new Date() }),
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe('NetworkPolicy', () => {
  const policy = new NetworkPolicy();

  it('gives the admin area to admins only', () => {
    expect(policy.manage(user(['admin']))).toBe(true);
    expect(policy.manage(user(['super_admin']))).toBe(true);
    expect(policy.manage(user(['provider'], 'p1'))).toBe(false);
    expect(policy.manage(null)).toBe(false);
  });

  it('opens the portal to staff linked to a provider', () => {
    expect(policy.portal(user(['provider'], 'p1'))).toBe(true);
    expect(policy.portal(user(['rights_officer'], 'p1'))).toBe(true);
    expect(policy.portal(user(['rights_officer']))).toBe(false);
    expect(policy.portal(user(['student'], 'p1'))).toBe(false);
    expect(policy.portal(null)).toBe(false);
  });

  it('lets staff edit only their own, non-archived provider', () => {
    const staff = user(['provider'], 'p1');
    expect(policy.edit(staff, provider('p1'))).toBe(true);
    expect(policy.edit(staff, provider('p2'))).toBe(false);
    expect(policy.edit(staff, provider('p1', true))).toBe(false);
  });

  it('lets admins edit any provider', () => {
    expect(policy.edit(user(['admin']), provider('p2'))).toBe(true);
  });
});
