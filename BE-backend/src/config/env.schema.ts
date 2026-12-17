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

  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),

  OBSERVE_APP_KEY: z.string().optional(),
  OBSERVE_APP_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;
