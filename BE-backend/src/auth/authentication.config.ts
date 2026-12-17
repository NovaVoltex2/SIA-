import type { AuthenticationModuleOptions, Duration } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';

/** AuthenticationModule options from validated config: bearer JWTs plus rotating refresh tokens. */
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
  };
}
