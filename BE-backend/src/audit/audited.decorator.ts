import { Reflector } from '@nestjs/core';
import type { AuditMeta } from './audit.types.js';

/** What an audited handler saw: route params, body, query and (on success) its result. */
export interface AuditedCall {
  params: Record<string, string>;
  body: unknown;
  query: Record<string, unknown>;
  result?: unknown;
}

export interface AuditedOptions {
  /** `assistance_request`, `referral`, `user`, `provider`, `category`... */
  resourceType?: string;
  /** The route param holding the resource's id (`ref`, `id`). */
  idParam?: string;
  /** For creates: the field of the handler's result holding the new id (usually `id`). */
  idFromResult?: string;
  /** Extra facts (statuses, field names). Sanitized: free text and secrets are dropped. */
  meta?: (call: AuditedCall) => AuditMeta | undefined;
}

export interface AuditedSpec extends AuditedOptions {
  /** A fixed action, or one picked from the call (e.g. `user.role_changed` vs `user.updated`). */
  action: string | ((call: AuditedCall) => string);
}

/**
 * Records an audit entry for the route: after the handler succeeds (`success`), or when it
 * answers 401/403 (`denied`) or 404 (`not_found`). The actor is the signed-in user.
 * Denials by the route's own `@Can()` happen before the handler and are recorded as
 * `access.denied` by the audit listener instead.
 *
 * @example @Audited('request.viewed', { resourceType: 'assistance_request', idParam: 'ref' })
 */
export const AuditedMetadata = Reflector.createDecorator<AuditedSpec>();

export function Audited(action: AuditedSpec['action'], options: AuditedOptions = {}) {
  return AuditedMetadata({ action, ...options });
}
