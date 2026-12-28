import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { tap } from 'rxjs';
import type { User } from '../users/user.types.js';
import { auditContextOf } from './audit-context.js';
import { AuditService } from './audit.service.js';
import type { AuditOutcome } from './audit.types.js';
import { AuditedMetadata, type AuditedCall, type AuditedSpec } from './audited.decorator.js';

const CASE_REF = /^SIA-\d{4}-\d{6}$/;

/**
 * Global (APP_INTERCEPTOR): does nothing unless the handler carries `@Audited()`.
 * Writing never delays or fails the response (AuditService.record doesn't throw or block).
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const spec = this.reflector.get(AuditedMetadata, context.getHandler());
    if (!spec || context.getType() !== 'http') return next.handle();

    const req = context.switchToHttp().getRequest<Request & { user?: User | null }>();
    let recorded = false;
    return next.handle().pipe(
      tap({
        next: (result: unknown) => {
          if (recorded) return; // streams: one entry per call
          recorded = true;
          this.write(spec, req, 'success', result);
        },
        error: (error: unknown) => {
          const outcome = outcomeOf(error);
          if (outcome) this.write(spec, req, outcome);
        },
      }),
    );
  }

  private write(spec: AuditedSpec, req: Request & { user?: User | null }, outcome: AuditOutcome, result?: unknown) {
    try {
      const call: AuditedCall = {
        params: (req.params ?? {}) as Record<string, string>,
        body: req.body,
        query: (req.query ?? {}) as Record<string, unknown>,
        ...(outcome === 'success' && { result }),
      };
      const resourceId = normalizeId(
        (spec.idParam && call.params[spec.idParam]) ||
          (spec.idFromResult && stringField(result, spec.idFromResult)) ||
          undefined,
      );
      const user = req.user ?? null;
      void this.audit.record({
        action: typeof spec.action === 'function' ? spec.action(call) : spec.action,
        outcome,
        actorId: user?.id ?? null,
        actorRoles: user ? [...user.roles] : [],
        ...(spec.resourceType && { resourceType: spec.resourceType }),
        ...(resourceId && { resourceId }),
        ...caseRefOf(call),
        ...(spec.meta && { meta: spec.meta(call) }),
        context: auditContextOf(req),
      });
    } catch {
      // A bad meta/action function must not break the response; the entry is skipped.
    }
  }
}

/** 401/403 are denials, 404 a miss (hidden records answer 404 too); other errors aren't audited here. */
export function outcomeOf(error: unknown): AuditOutcome | null {
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : typeof (error as { status?: unknown })?.status === 'number'
        ? (error as { status: number }).status
        : undefined;
  if (status === 401 || status === 403) return 'denied';
  if (status === 404) return 'not_found';
  return null;
}

/** The case an entry belongs to: the `:ref` param, or the ref in the result. */
function caseRefOf(call: AuditedCall): { caseRef?: string } {
  const candidates = [
    call.params.ref,
    stringField(call.result, 'ref'),
    stringField((call.result as { request?: unknown } | undefined)?.request, 'ref'),
  ];
  const ref = candidates.find((value) => typeof value === 'string' && CASE_REF.test(value.toUpperCase()));
  return ref ? { caseRef: ref.toUpperCase() } : {};
}

/** Refs are matched case-insensitively by the routes: store them upper-case, like the records. */
function normalizeId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const id = value.slice(0, 128);
  return CASE_REF.test(id.toUpperCase()) ? id.toUpperCase() : id;
}

function stringField(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' ? field : undefined;
}
