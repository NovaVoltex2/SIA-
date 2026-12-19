import type { AuthenticationContext } from '@nestjs/authentication';
import type { UsersRepository } from '../users/users.repository.js';
import { authenticationEntry, authorizationEntry, responseEntry } from './audit-events.listener.js';
import type { AuditLogsRepository } from './audit-logs.repository.js';
import { AuditService } from './audit.service.js';
import { sanitizeMeta } from './audit.types.js';

describe('sanitizeMeta', () => {
  it('keeps small facts and drops free text, secrets, objects and long strings', () => {
    expect(
      sanitizeMeta({
        from: 'triaged',
        to: 'referred',
        count: 2,
        locked: false,
        fields: ['roles', 'status'],
        description: 'my landlord threatens me',
        note: 'x',
        Body: 'x',
        password: 'hunter2',
        refreshToken: 'abc',
        passwordHash: 'h',
        nested: { a: 1 },
        long: 'x'.repeat(101),
        huge: Array.from({ length: 21 }, () => 'a'),
      }),
    ).toEqual({ from: 'triaged', to: 'referred', count: 2, locked: false, fields: ['roles', 'status'] });
  });

  it('returns undefined when nothing is left', () => {
    expect(sanitizeMeta({ message: 'hello' })).toBeUndefined();
    expect(sanitizeMeta(undefined)).toBeUndefined();
  });
});

describe('AuditService.record', () => {
  const signedIn = { id: '64b000000000000000000001', roles: ['admin'] };

  function service(insert: ReturnType<typeof vi.fn>, findById = vi.fn().mockResolvedValue(null)) {
    return new AuditService(
      { insert } as unknown as AuditLogsRepository,
      { findById } as unknown as UsersRepository,
      { user: signedIn } as unknown as AuthenticationContext,
    );
  }

  it('defaults to the signed-in user and success, and sanitizes meta', async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    await service(insert).record({ action: 'request.viewed', meta: { note: 'secret', to: 'closed' } });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'request.viewed',
        outcome: 'success',
        actorId: signedIn.id,
        actorRoles: ['admin'],
        meta: { to: 'closed' },
      }),
    );
  });

  it("looks up another actor's roles, and gives 'system' none", async () => {
    const insert = vi.fn().mockResolvedValue(undefined);
    const findById = vi.fn().mockResolvedValue({ roles: ['student'] });
    const audit = service(insert, findById);
    await audit.record({ action: 'request.submitted', actorId: '64b000000000000000000002' });
    await audit.record({ action: 'request.escalated', actorId: 'system' });
    expect(insert.mock.calls.map(([entry]) => entry.actorRoles)).toEqual([['student'], []]);
  });

  it('never throws into the caller when the write fails', async () => {
    const insert = vi.fn().mockRejectedValue(new Error('mongo down'));
    const audit = service(insert);
    await expect(audit.record({ action: 'request.viewed' })).resolves.toBeUndefined();
    await expect(audit.flush()).resolves.toBeUndefined();
  });
});

describe('event mapping', () => {
  const base = { requestId: 'r1', ref: 'SIA-2026-000001', studentId: 's1', actorId: 'a1' };

  it('files response events under the record they concern, with the case ref', () => {
    expect(responseEntry('referral.accepted', { ...base, referralId: 'f1', providerId: 'p1' })).toMatchObject({
      action: 'referral.accepted',
      resourceType: 'referral',
      resourceId: 'f1',
      caseRef: 'SIA-2026-000001',
      meta: { referralId: 'f1', providerId: 'p1' },
    });
    expect(responseEntry('consent.granted', { ...base, consentId: 'c1' })).toMatchObject({
      resourceType: 'consent',
      resourceId: 'c1',
    });
    expect(responseEntry('case_note.created', { ...base, noteId: 'n1' })).toMatchObject({
      resourceType: 'case_note',
      resourceId: 'n1',
    });
    expect(responseEntry('request.submitted', base)).toMatchObject({
      resourceType: 'assistance_request',
      resourceId: 'SIA-2026-000001',
    });
  });

  it('records sign-ins without addresses, and skips unknown-address reset requests', () => {
    expect(authenticationEntry({ type: 'sign-in', userId: 'u1', method: 'password' })).toMatchObject({
      action: 'auth.signed_in',
      actorId: 'u1',
      meta: { method: 'password' },
    });
    expect(authenticationEntry({ type: 'password-reset-requested', email: 'a@b.c' })).toBeNull();
    expect(
      JSON.stringify(authenticationEntry({ type: 'password-reset-requested', email: 'a@b.c', userId: 'u1' })),
    ).not.toContain('a@b.c');
  });

  it('records 403 denials with the check that refused, not 401s', () => {
    const user = { id: 'u1', roles: ['student'] };
    expect(
      authorizationEntry({ type: 'denied', policy: 'AuditPolicy', ability: 'read', reason: 'forbidden', user, args: [] }),
    ).toMatchObject({ action: 'access.denied', outcome: 'denied', actorId: 'u1', meta: { policy: 'AuditPolicy' } });
    expect(
      authorizationEntry({ type: 'denied', policy: 'P', ability: 'a', reason: 'unauthenticated', user: null, args: [] }),
    ).toBeNull();
  });
});
