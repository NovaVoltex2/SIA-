import type { NextFunction, Request, Response } from 'express';
import { REQUEST_ID_HEADER } from '../common/request-id.js';

/**
 * Reads and parses the WhatsApp webhook's JSON body itself, keeping the exact bytes as
 * `req.rawBody` for the signature check, with a larger limit than the app's 100 kB (media
 * arrive base64-encoded in the body). Mounted on the webhook path only, before the global
 * parser, which then sees a consumed stream and skips the request.
 */
export function rawJsonBody(limitBytes: number) {
  return (req: Request & { rawBody?: Buffer }, res: Response, next: NextFunction) => {
    if (req.method !== 'POST') return next();
    const fail = (statusCode: number, error: string, message: string) => {
      res.status(statusCode).json({
        statusCode,
        error,
        message,
        path: req.originalUrl,
        requestId: res.getHeader(REQUEST_ID_HEADER),
        timestamp: new Date().toISOString(),
      });
    };
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
      // WuzAPI must run with WEBHOOK_FORMAT=json.
      req.resume();
      return fail(415, 'Unsupported Media Type', 'Expected application/json (set WEBHOOK_FORMAT=json)');
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limitBytes) {
      req.resume();
      return fail(413, 'Payload Too Large', 'Request body too large');
    }

    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > limitBytes) {
        done = true;
        req.resume();
        fail(413, 'Payload Too Large', 'Request body too large');
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (error) => {
      if (done) return;
      done = true;
      next(error);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const raw = Buffer.concat(chunks);
      try {
        req.body = raw.length ? JSON.parse(raw.toString('utf8')) : {};
      } catch {
        return fail(400, 'Bad Request', 'Malformed JSON body');
      }
      req.rawBody = raw;
      next();
    });
  };
}
