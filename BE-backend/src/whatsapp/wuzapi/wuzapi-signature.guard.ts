import { CanActivate, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../../config/env.schema.js';
import { payloadToken, sameSecret, verifyWuzapiSignature, WUZAPI_SIGNATURE_HEADER } from './wuzapi-webhook.js';

/**
 * Checks that a webhook really comes from SIA's WuzAPI:
 * - WUZAPI_WEBHOOK_HMAC_KEY set: `x-hmac-signature` must be the HMAC of the raw body (constant-
 *   time comparison); missing or wrong → 401.
 * - not set: refused (401) in production; accepted with a warning in development and tests.
 * - a `token` in the payload (older WuzAPI versions send one) must be WUZAPI_USER_TOKEN.
 *
 * Not `@nestjs/webhooks`: its receivers need a signing secret always (no unsigned development
 * mode), and its de-duplication runs on the outbox inbox, which has stores for PostgreSQL and
 * memory only; here de-duplication is the unique `waMessageId` index in MongoDB. Its constant-
 * time comparison is reproduced with `timingSafeEqual`.
 */
@Injectable()
export class WuzapiSignatureGuard implements CanActivate {
  private readonly logger = new Logger('WhatsApp');
  private readonly key?: string;
  private readonly userToken?: string;
  private readonly production: boolean;
  private warned = false;

  constructor(config: ConfigService<Env, true>) {
    this.key = config.get('WUZAPI_WEBHOOK_HMAC_KEY', { infer: true });
    this.userToken = config.get('WUZAPI_USER_TOKEN', { infer: true });
    this.production = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { rawBody?: Buffer }>();
    if (this.key) {
      if (!verifyWuzapiSignature(this.key, req.rawBody, req.headers[WUZAPI_SIGNATURE_HEADER])) {
        throw new UnauthorizedException('Invalid webhook signature');
      }
    } else if (this.production) {
      this.logger.error('WhatsApp webhook refused: WUZAPI_WEBHOOK_HMAC_KEY is not set');
      throw new UnauthorizedException('Invalid webhook signature');
    } else if (!this.warned) {
      this.warned = true;
      this.logger.warn('WUZAPI_WEBHOOK_HMAC_KEY is not set: WhatsApp webhooks are accepted unsigned (never in production)');
    }

    const token = payloadToken(req.body);
    if (token !== undefined && this.userToken && !sameSecret(token, this.userToken)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }
    return true;
  }
}
