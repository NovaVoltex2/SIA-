import { ForbiddenException, NotFoundException, ConflictException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthorizationError } from '@nestjs/authorization';
import { lastValueFrom, of, throwError } from 'rxjs';
import { AuditInterceptor, outcomeOf } from './audit.interceptor.js';
import type { AuditService } from './audit.service.js';
import { changedFields } from './audit.types.js';
import { Audited } from './audited.decorator.js';

class CasesController {
  @Audited('request.viewed', { resourceType: 'assistance_request', idParam: 'ref' })
  view() {}

  @Audited('provider.created', { resourceType: 'provider', idFromResult: 'id' })
  create() {}

  @Audited(({ body }) => ((body as { roles?: string[] }).roles ? 'user.role_changed' : 'user.updated'), {
    resourceType: 'user',
    idParam: 'id',
    meta: ({ body }) => ({ fields: changedFields(body), description: 'never stored here' }),
  })
  update() {}

  notAudited() {}
}

const user = { id: 'u1', roles: ['rights_officer'] };

function contextFor(handler: () => void, req: Record<string, unknown>): ExecutionContext {
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => CasesController,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function request(extra: Record<string, unknown> = {}) {
  return {
    user,
    params: {},
    body: {},
    query: {},
    ip: '10.0.0.7',
    headers: { 'user-agent': 'vitest', 'x-request-id': 'req-1' },
    ...extra,
  };
}

describe('AuditInterceptor with @Audited', () => {
  let record: ReturnType<typeof vi.fn>;
  let interceptor: AuditInterceptor;
  // Handlers are only used as metadata keys here, never called.
  /* oxlint-disable typescript/unbound-method */
  const proto = CasesController.prototype;

  beforeEach(() => {
    record = vi.fn().mockResolvedValue(undefined);
    interceptor = new AuditInterceptor(new Reflector(), { record } as unknown as AuditService);
  });

  it('records the signed-in user, the resource, the case and the request after success', async () => {
    const req = request({ params: { ref: 'sia-2026-000042' } });
    const result = await lastValueFrom(
      interceptor.intercept(contextFor(proto.view, req), { handle: () => of({ ref: 'SIA-2026-000042' }) }),
    );
    expect(result).toEqual({ ref: 'SIA-2026-000042' });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      action: 'request.viewed',
      outcome: 'success',
      actorId: 'u1',
      actorRoles: ['rights_officer'],
      resourceType: 'assistance_request',
      resourceId: 'SIA-2026-000042',
      caseRef: 'SIA-2026-000042',
      context: { ip: '10.0.0.7', userAgent: 'vitest', requestId: 'req-1' },
    });
  });

  it('takes the id of a created record from the result', async () => {
    await lastValueFrom(
      interceptor.intercept(contextFor(proto.create, request()), { handle: () => of({ id: 'p123' }) }),
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'provider.created', resourceId: 'p123', outcome: 'success' }),
    );
  });

  it('picks the action from the call and keeps only field names in meta', async () => {
    const req = request({ params: { id: 'u9' }, body: { roles: ['admin'], displayName: 'Secret Name' } });
    await lastValueFrom(interceptor.intercept(contextFor(proto.update, req), { handle: () => of({}) }));
    const entry = record.mock.calls[0][0];
    expect(entry.action).toBe('user.role_changed');
    // AuditService sanitizes meta again; the interceptor passes the field names only.
    expect(entry.meta.fields).toEqual(['displayName', 'roles']);
    expect(JSON.stringify(entry)).not.toContain('Secret Name');
  });

  it('records denials (403) and misses (404), and rethrows them unchanged', async () => {
    const req = request({ params: { ref: 'SIA-2026-000043' } });
    const denied = new ForbiddenException();
    await expect(
      lastValueFrom(interceptor.intercept(contextFor(proto.view, req), { handle: () => throwError(() => denied) })),
    ).rejects.toBe(denied);
    await expect(
      lastValueFrom(
        interceptor.intercept(contextFor(proto.view, req), {
          handle: () => throwError(() => new NotFoundException()),
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(record.mock.calls.map(([entry]) => entry.outcome)).toEqual(['denied', 'not_found']);
    expect(record.mock.calls[0][0]).toMatchObject({ resourceId: 'SIA-2026-000043', caseRef: 'SIA-2026-000043' });
  });

  it('does not record other errors (validation, conflicts, crashes)', async () => {
    await expect(
      lastValueFrom(
        interceptor.intercept(contextFor(proto.view, request()), {
          handle: () => throwError(() => new ConflictException()),
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(record).not.toHaveBeenCalled();
  });

  it('leaves handlers without @Audited alone', async () => {
    await lastValueFrom(interceptor.intercept(contextFor(proto.notAudited, request()), { handle: () => of(1) }));
    expect(record).not.toHaveBeenCalled();
  });

  it('never fails the response when building the entry throws', async () => {
    record.mockImplementation(() => {
      throw new Error('boom');
    });
    const result = await lastValueFrom(
      interceptor.intercept(contextFor(proto.view, request()), { handle: () => of('ok') }),
    );
    expect(result).toBe('ok');
  });
});

describe('outcomeOf', () => {
  it('maps 401/403 to denied and 404 to not_found, including authorization errors', () => {
    expect(outcomeOf(new AuthorizationError('forbidden', 'P', 'a'))).toBe('denied');
    expect(outcomeOf(new AuthorizationError('unauthenticated', 'P', 'a'))).toBe('denied');
    expect(outcomeOf(new NotFoundException())).toBe('not_found');
    expect(outcomeOf(new ConflictException())).toBeNull();
    expect(outcomeOf(new Error('crash'))).toBeNull();
  });
});
