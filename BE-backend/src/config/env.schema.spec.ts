import { envSchema } from './env.schema.js';

const base = { MONGODB_URI: 'mongodb://localhost:27017/sia' };

describe('envSchema', () => {
  it('applies defaults', () => {
    const env = envSchema.parse(base);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      CORS_ORIGINS: [],
      TRUST_PROXY: 0,
      SWAGGER_ENABLED: true,
      THROTTLE_TTL_MS: 60_000,
      THROTTLE_LIMIT: 100,
    });
  });

  it('coerces numbers and booleans from strings', () => {
    const env = envSchema.parse({
      ...base,
      PORT: '8080',
      TRUST_PROXY: '2',
      SWAGGER_ENABLED: 'false',
    });
    expect(env.PORT).toBe(8080);
    expect(env.TRUST_PROXY).toBe(2);
    expect(env.SWAGGER_ENABLED).toBe(false);
  });

  it('splits CORS_ORIGINS into a trimmed list', () => {
    const env = envSchema.parse({
      ...base,
      CORS_ORIGINS: ' http://localhost:5173 , https://sia.example.edu,,',
    });
    expect(env.CORS_ORIGINS).toEqual([
      'http://localhost:5173',
      'https://sia.example.edu',
    ]);
  });

  it('accepts mongodb+srv URIs', () => {
    expect(
      envSchema.safeParse({
        MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/sia',
      }).success,
    ).toBe(true);
  });

  it('rejects a missing or malformed MONGODB_URI', () => {
    expect(envSchema.safeParse({}).success).toBe(false);
    expect(
      envSchema.safeParse({ MONGODB_URI: 'postgres://localhost/sia' }).success,
    ).toBe(false);
  });

  it('rejects an unknown NODE_ENV and an out-of-range PORT', () => {
    expect(envSchema.safeParse({ ...base, NODE_ENV: 'staging' }).success).toBe(
      false,
    );
    expect(envSchema.safeParse({ ...base, PORT: '70000' }).success).toBe(false);
  });

  it('rejects a SWAGGER_ENABLED value that is not a boolean word', () => {
    expect(
      envSchema.safeParse({ ...base, SWAGGER_ENABLED: 'maybe' }).success,
    ).toBe(false);
  });
});
