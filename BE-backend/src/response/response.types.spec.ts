import {
  ACTIVE_REFERRAL_STATUSES,
  canMoveReferral,
  canMoveRequest,
  OPEN_REQUEST_STATUSES,
  REFERRAL_STATUSES,
  REFERRAL_TRANSITIONS,
  REQUEST_STATUSES,
  REQUEST_TRANSITIONS,
} from './response.types.js';

describe('request state machine', () => {
  it('follows the happy path from submission to closure', () => {
    const path = ['submitted', 'triaged', 'referred', 'in_progress', 'resolved', 'closed'] as const;
    for (let i = 0; i < path.length - 1; i++) {
      expect(canMoveRequest(path[i], path[i + 1])).toBe(true);
    }
  });

  it('cannot skip ahead or leave a terminal status', () => {
    expect(canMoveRequest('submitted', 'resolved')).toBe(false);
    expect(canMoveRequest('triaged', 'in_progress')).toBe(false);
    expect(canMoveRequest('closed', 'in_progress')).toBe(false);
    expect(canMoveRequest('withdrawn', 'submitted')).toBe(false);
  });

  it('lets an open request be withdrawn or escalated, and not a resolved one', () => {
    for (const status of ['submitted', 'triaged', 'referred', 'in_progress'] as const) {
      expect(canMoveRequest(status, 'withdrawn')).toBe(true);
      expect(canMoveRequest(status, 'escalated_emergency')).toBe(true);
    }
    expect(canMoveRequest('resolved', 'withdrawn')).toBe(false);
  });

  it('only names known statuses', () => {
    for (const targets of Object.values(REQUEST_TRANSITIONS)) {
      for (const target of targets) expect(REQUEST_STATUSES).toContain(target);
    }
    expect(OPEN_REQUEST_STATUSES).not.toContain('closed');
    expect(OPEN_REQUEST_STATUSES).not.toContain('withdrawn');
  });
});

describe('referral state machine', () => {
  it('goes out only after consent', () => {
    expect(canMoveReferral('pending_consent', 'sent')).toBe(true);
    expect(canMoveReferral('pending_consent', 'accepted')).toBe(false);
    expect(canMoveReferral('pending_consent', 'info_requested')).toBe(false);
  });

  it('returns to the provider when the student answers', () => {
    expect(canMoveReferral('sent', 'info_requested')).toBe(true);
    expect(canMoveReferral('info_requested', 'sent')).toBe(true);
  });

  it('ends for good once redirected, declined, closed or cancelled', () => {
    for (const status of ['redirected', 'declined', 'closed', 'cancelled'] as const) {
      expect(REFERRAL_TRANSITIONS[status]).toEqual([]);
      expect(ACTIVE_REFERRAL_STATUSES).not.toContain(status);
    }
  });

  it('only names known statuses', () => {
    for (const targets of Object.values(REFERRAL_TRANSITIONS)) {
      for (const target of targets) expect(REFERRAL_STATUSES).toContain(target);
    }
  });
});
