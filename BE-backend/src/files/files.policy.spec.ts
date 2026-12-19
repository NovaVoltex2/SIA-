import type { Consent, Referral } from '../response/response.types.js';
import type { User } from '../users/user.types.js';
import { FilesPolicy } from './files.policy.js';

const policy = new FilesPolicy();
const staff = { id: 'u1', roles: ['provider'], providerId: 'p1' } as User;
const referral = { id: 'r1', toProviderId: 'p1', status: 'accepted' } as Referral;
const consent = (scopes: Consent['scopes'], extra: Partial<Consent> = {}) =>
  ({ id: 'c1', referralId: 'r1', scopes, ...extra }) as Consent;

describe('FilesPolicy.readShared', () => {
  it('allows the provider when the student shared documents on this referral', () => {
    expect(policy.readShared(staff, { referral, consent: consent(['share_summary', 'share_documents']) })).toBe(true);
  });

  it('refuses without share_documents, once revoked, or without a consent', () => {
    expect(policy.readShared(staff, { referral, consent: consent(['share_summary']) })).toBe(false);
    expect(
      policy.readShared(staff, { referral, consent: consent(['share_documents'], { revokedAt: new Date() }) }),
    ).toBe(false);
    expect(policy.readShared(staff, { referral, consent: null })).toBe(false);
  });

  it("refuses another provider, a consent for another referral, and statuses the provider can't see", () => {
    const shared = consent(['share_documents']);
    expect(policy.readShared({ ...staff, providerId: 'p2' }, { referral, consent: shared })).toBe(false);
    expect(policy.readShared(staff, { referral, consent: { ...shared, referralId: 'r2' } })).toBe(false);
    for (const status of ['pending_consent', 'declined', 'redirected', 'cancelled'] as const) {
      expect(policy.readShared(staff, { referral: { ...referral, status }, consent: shared })).toBe(false);
    }
  });
});
