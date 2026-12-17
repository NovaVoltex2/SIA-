import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_ID = /^[\w.-]{1,128}$/;

/**
 * Middleware (runs before guards, so 401/403/429 responses carry the id too).
 * Reuses a well-formed incoming X-Request-Id (Cloudflare, App Runner, the frontend),
 * otherwise generates one. The value lands in logs and headers, so it is validated first.
 */
export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header(REQUEST_ID_HEADER);
  const id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  req.headers[REQUEST_ID_HEADER] = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  next();
}
