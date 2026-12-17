import { z } from 'zod';

/** Comma-separated list → trimmed, non-empty strings. */
const csv = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

/** A lifetime such as `15m`, `30d`: digits plus s, m, h or d. */
const duration = z
  .string()
  .regex(/^\d+[smhd]$/, 'must be a duration such as 15m, 12h or 30d');

/**
 * Every environment variable the backend reads, validated at startup.
 * A missing or malformed value stops the app before it serves anything.
 * Later phases add their variables here (see docs/IMPLEMENTATION_PLAN.md §9.3).
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),

  /** Browser origins allowed to call the API (the React app). Empty: no cross-origin access. */
  CORS_ORIGINS: csv,
  /** Proxy hops in front of the app (Cloudflare + App Runner = 2). 0 when called directly. */
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  /** Serve the OpenAPI document and Swagger UI at /docs. */
  SWAGGER_ENABLED: z.stringbool().default(true),

  MONGODB_URI: z
    .string()
    .regex(
      /^mongodb(\+srv)?:\/\//,
      'must be a mongodb:// or mongodb+srv:// URI',
    ),

  /** HS256 secret for access tokens: at least 32 bytes (`openssl rand -base64 48`). */
  AUTH_ACCESS_TOKEN_KEY: z
    .string()
    .refine((value) => Buffer.byteLength(value, 'utf8') >= 32, {
      message: 'must be at least 32 bytes (openssl rand -base64 48)',
    }),
  AUTH_ACCESS_TOKEN_TTL: duration.default('15m'),
  AUTH_REFRESH_TOKEN_TTL: duration.default('30d'),
  /** A sign-in can be refreshed for at most this long, however often it rotates. */
  AUTH_REFRESH_TOKEN_ABSOLUTE_TTL: duration.default('90d'),
  AUTH_ISSUER: z.string().min(1).default('sia-be'),
  AUTH_AUDIENCE: z.string().min(1).default('sia'),

  /**
   * AES-256-GCM key for sensitive fields at rest (request descriptions, case notes, messages):
   * 32 random bytes, base64 (`openssl rand -base64 32`). Losing it makes that data unreadable.
   */
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, {
      message: 'must be 32 bytes, base64-encoded (openssl rand -base64 32)',
    }),

  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),

  OBSERVE_APP_KEY: z.string().optional(),
  OBSERVE_APP_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;
