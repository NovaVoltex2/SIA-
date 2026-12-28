import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { REQUEST_ID_HEADER } from '../common/request-id.js';
import type { AuditRequestContext } from './audit.types.js';

const MAX_USER_AGENT = 256;
const storage = new AsyncLocalStorage<AuditRequestContext>();

/** The current HTTP request's ip, user agent and request id, or {} outside a request. */
export function currentAuditContext(): AuditRequestContext {
  return storage.getStore() ?? {};
}

export function auditContextOf(req: Pick<Request, 'ip' | 'headers'>): AuditRequestContext {
  const userAgent = req.headers['user-agent'];
  const requestId = req.headers[REQUEST_ID_HEADER];
  return {
    ...(req.ip && { ip: req.ip }),
    ...(typeof userAgent === 'string' && { userAgent: userAgent.slice(0, MAX_USER_AGENT) }),
    ...(typeof requestId === 'string' && { requestId }),
  };
}

/**
 * Opens the request's audit context before guards run, so entries written by event listeners
 * (domain events, sign-ins, authorization denials) know where the request came from.
 * Runs after the request-id middleware (app.use), so the id is already set.
 */
@Injectable()
export class AuditContextMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    storage.run(auditContextOf(req), next);
  }
}
