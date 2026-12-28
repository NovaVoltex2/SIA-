import { hkdfSync } from 'node:crypto';
import type { AuthenticationModuleOptions, Duration } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';

/** AuthenticationModule options from validated config: bearer JWTs, rotating refresh tokens, TOTP. */
export function authenticationOptions(
  config: ConfigService<Env, true>,
): AuthenticationModuleOptions {
  return {
    accessToken: {
      key: config.get('AUTH_ACCESS_TOKEN_KEY', { infer: true }),
      ttl: config.get('AUTH_ACCESS_TOKEN_TTL', { infer: true }) as Duration,
      issuer: config.get('AUTH_ISSUER', { infer: true }),
      audience: config.get('AUTH_AUDIENCE', { infer: true }),
    },
    refreshToken: {
      ttl: config.get('AUTH_REFRESH_TOKEN_TTL', { infer: true }) as Duration,
      absoluteTtl: config.get('AUTH_REFRESH_TOKEN_ABSOLUTE_TTL', { infer: true }) as Duration,
    },
    // Two-step login for staff (src/auth/mfa.controller.ts): 5 wrong codes lock it for 15 minutes.
    mfa: {
      issuer: 'SIA',
      encryption: { keys: [mfaKey(config.get('DATA_ENCRYPTION_KEY', { infer: true }))] },
    },
  };
}

/** Authenticator secrets get a key of their own, derived from DATA_ENCRYPTION_KEY: nothing more to back up. */
function mfaKey(dataKey: string): Buffer {
  return Buffer.from(hkdfSync('sha256', Buffer.from(dataKey, 'base64'), '', 'sia mfa totp secrets v1', 32));
}
