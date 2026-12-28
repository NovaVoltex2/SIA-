import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import { WuzapiSignatureGuard } from './wuzapi-signature.guard.js';
import { wuzapiSignature } from './wuzapi-webhook.js';

const KEY = 'h'.repeat(40);

function guard(env: Partial<Env>) {
  return new WuzapiSignatureGuard({ get: (name: keyof Env) => env[name] } as unknown as ConfigService<Env, true>);
}

function call(body: object, headers: Record<string, string> = {}) {
  const rawBody = Buffer.from(JSON.stringify(body));
  const req = { rawBody, body, headers };
  return { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
}

describe('WuzapiSignatureGuard', () => {
  const body = { type: 'Message', event: {} };
  const signed = (b: object = body) => ({ 'x-hmac-signature': wuzapiSignature(KEY, JSON.stringify(b)) });

  it('lets a correctly signed body through', () => {
    expect(guard({ NODE_ENV: 'production', WUZAPI_WEBHOOK_HMAC_KEY: KEY }).canActivate(call(body, signed()))).toBe(true);
  });

  it('answers 401 for a missing or wrong signature when a key is set', () => {
    const g = guard({ NODE_ENV: 'development', WUZAPI_WEBHOOK_HMAC_KEY: KEY });
    expect(() => g.canActivate(call(body))).toThrow(UnauthorizedException);
    expect(() => g.canActivate(call(body, { 'x-hmac-signature': 'a'.repeat(64) }))).toThrow(UnauthorizedException);
    expect(() => g.canActivate(call({ ...body, extra: 1 }, signed()))).toThrow(UnauthorizedException);
  });

  it('refuses unsigned webhooks in production without a key, accepts them elsewhere', () => {
    expect(() => guard({ NODE_ENV: 'production' }).canActivate(call(body))).toThrow(UnauthorizedException);
    expect(guard({ NODE_ENV: 'development' }).canActivate(call(body))).toBe(true);
    expect(guard({ NODE_ENV: 'test' }).canActivate(call(body))).toBe(true);
  });

  it('checks a payload token against the user token when both exist', () => {
    const g = guard({ NODE_ENV: 'test', WUZAPI_USER_TOKEN: 'user-token' });
    expect(g.canActivate(call({ ...body, token: 'user-token' }))).toBe(true);
    expect(() => g.canActivate(call({ ...body, token: 'other' }))).toThrow(UnauthorizedException);
  });
});
