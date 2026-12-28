import { envSchema } from './env.schema.js';

const base = {
  MONGODB_URI: 'mongodb://localhost:27017/sia',
  AUTH_ACCESS_TOKEN_KEY: 'x'.repeat(32),
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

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
        ...base,
        MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/sia',
      }).success,
    ).toBe(true);
  });

  it('defaults the token lifetimes and claims', () => {
    expect(envSchema.parse(base)).toMatchObject({
      AUTH_ACCESS_TOKEN_TTL: '15m',
      AUTH_REFRESH_TOKEN_TTL: '30d',
      AUTH_REFRESH_TOKEN_ABSOLUTE_TTL: '90d',
      AUTH_ISSUER: 'sia-be',
      AUTH_AUDIENCE: 'sia',
    });
  });

  it('rejects an access token key under 32 bytes, or a missing one', () => {
    expect(
      envSchema.safeParse({ ...base, AUTH_ACCESS_TOKEN_KEY: 'short-secret' })
        .success,
    ).toBe(false);
    const { AUTH_ACCESS_TOKEN_KEY: _, ...withoutKey } = base;
    expect(envSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('keeps queue consumers off and SMS unconfigured by default', () => {
    const env = envSchema.parse(base);
    expect(env).toMatchObject({
      QUEUE_CONSUMERS_ENABLED: false,
      QUEUE_CONCURRENCY: 5,
      NOTIFICATIONS_SWEEP_AFTER_MINUTES: 10,
    });
    expect(env.AFRICASTALKING_API_KEY).toBeUndefined();
    expect(envSchema.parse({ ...base, QUEUE_CONSUMERS_ENABLED: 'true' }).QUEUE_CONSUMERS_ENABLED).toBe(true);
    // `KEY=` in .env means unset.
    const blank = envSchema.parse({ ...base, AFRICASTALKING_API_KEY: '', WEB_APP_URL: '' });
    expect(blank.AFRICASTALKING_API_KEY).toBeUndefined();
    expect(blank.WEB_APP_URL).toBeUndefined();
  });

  it('defaults the follow-up delays and bounds them', () => {
    expect(envSchema.parse(base)).toMatchObject({
      FOLLOW_UP_CONSENT_REMINDER_HOURS: 48,
      FOLLOW_UP_PROVIDER_REMINDER_HOURS: 24,
      FOLLOW_UP_REFERRAL_SLA_HOURS: 48,
      FOLLOW_UP_INFO_REMINDER_HOURS: 72,
      FOLLOW_UP_STALE_CASE_DAYS: 7,
      FOLLOW_UP_RESOLVED_CHECKIN_DAYS: 7,
      FOLLOW_UP_AGENT_CHECKIN_DAYS: 3,
    });
    expect(envSchema.parse({ ...base, FOLLOW_UP_REFERRAL_SLA_HOURS: '12' }).FOLLOW_UP_REFERRAL_SLA_HOURS).toBe(12);
    expect(envSchema.safeParse({ ...base, FOLLOW_UP_PROVIDER_REMINDER_HOURS: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, FOLLOW_UP_STALE_CASE_DAYS: '91' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, FOLLOW_UP_AGENT_CHECKIN_DAYS: '1.5' }).success).toBe(false);
  });

  it('defaults and bounds the invite and pending-upload lifetimes', () => {
    expect(envSchema.parse(base)).toMatchObject({ INVITE_TTL_HOURS: 72, FILES_PENDING_TTL_HOURS: 24 });
    expect(envSchema.parse({ ...base, FILES_PENDING_TTL_HOURS: '6' }).FILES_PENDING_TTL_HOURS).toBe(6);
    expect(envSchema.parse({ ...base, INVITE_TTL_HOURS: '24' }).INVITE_TTL_HOURS).toBe(24);
    expect(envSchema.safeParse({ ...base, FILES_PENDING_TTL_HOURS: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, FILES_PENDING_TTL_HOURS: '721' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, INVITE_TTL_HOURS: '1.5' }).success).toBe(false);
  });

  it('rejects a malformed duration', () => {
    expect(
      envSchema.safeParse({ ...base, AUTH_ACCESS_TOKEN_TTL: '15 minutes' })
        .success,
    ).toBe(false);
  });

  it('rejects a missing or malformed MONGODB_URI', () => {
    expect(
      envSchema.safeParse({ AUTH_ACCESS_TOKEN_KEY: base.AUTH_ACCESS_TOKEN_KEY })
        .success,
    ).toBe(false);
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

  it('leaves WhatsApp disabled by default and checks its values', () => {
    const env = envSchema.parse(base);
    expect(env.WUZAPI_URL).toBeUndefined();
    expect(env.WUZAPI_USER_TOKEN).toBeUndefined();
    expect(env.WUZAPI_WEBHOOK_HMAC_KEY).toBeUndefined();
    expect(env).toMatchObject({
      WHATSAPP_SWEEP_AFTER_MINUTES: 5,
      WHATSAPP_MAX_OUTBOUND_PER_MINUTE: 10,
      WHATSAPP_MAX_OUTBOUND_GLOBAL_PER_MINUTE: 60,
    });
    expect(envSchema.parse({ ...base, WHATSAPP_SWEEP_AFTER_MINUTES: '2' }).WHATSAPP_SWEEP_AFTER_MINUTES).toBe(2);
    expect(envSchema.safeParse({ ...base, WHATSAPP_SWEEP_AFTER_MINUTES: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, WHATSAPP_MAX_OUTBOUND_PER_MINUTE: '0' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, WUZAPI_URL: 'not a url' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, WUZAPI_WEBHOOK_HMAC_KEY: 'short' }).success).toBe(false);
    expect(
      envSchema.safeParse({ ...base, WUZAPI_URL: 'http://127.0.0.1:8088', WUZAPI_WEBHOOK_HMAC_KEY: 'k'.repeat(32) })
        .success,
    ).toBe(true);
  });

  it('defaults the AI settings and leaves the provider to llm.config', () => {
    expect(envSchema.parse(base)).toMatchObject({
      GEMINI_CHAT_MODEL: 'gemini-2.5-flash',
      GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
      EMBEDDING_DIMENSIONS: 768,
      LLM_TIMEOUT_MS: 20_000,
      LLM_MAX_OUTPUT_TOKENS: 1024,
      LLM_TURN_TOKEN_BUDGET: 20_000,
    });
    expect(envSchema.parse(base).RAG_MIN_SCORE).toBeUndefined();
    expect(envSchema.parse({ ...base, RAG_MIN_SCORE: '0.65' }).RAG_MIN_SCORE).toBe(0.65);
    expect(envSchema.parse(base).LLM_PROVIDER).toBeUndefined();
    expect(envSchema.parse(base).GEMINI_API_KEY).toBeUndefined();
    // `KEY=` in a .env file is unset, not an empty key.
    expect(envSchema.parse({ ...base, GEMINI_API_KEY: '', LLM_PROVIDER: '' })).toMatchObject({
      GEMINI_API_KEY: undefined,
      LLM_PROVIDER: undefined,
    });
  });

  it('defaults and bounds the classifier history', () => {
    expect(envSchema.parse(base).AGENT_CLASSIFIER_HISTORY_TURNS).toBe(6);
    expect(envSchema.parse({ ...base, AGENT_CLASSIFIER_HISTORY_TURNS: '0' }).AGENT_CLASSIFIER_HISTORY_TURNS).toBe(0);
    expect(envSchema.safeParse({ ...base, AGENT_CLASSIFIER_HISTORY_TURNS: '21' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, AGENT_CLASSIFIER_HISTORY_TURNS: '-1' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, AGENT_CLASSIFIER_HISTORY_TURNS: '2.5' }).success).toBe(false);
  });

  it('rejects an unknown LLM_PROVIDER and out-of-range AI numbers', () => {
    expect(envSchema.safeParse({ ...base, LLM_PROVIDER: 'openai' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, EMBEDDING_DIMENSIONS: '4' }).success).toBe(false);
    expect(envSchema.safeParse({ ...base, RAG_MIN_SCORE: '1.5' }).success).toBe(false);
    expect(envSchema.parse({ ...base, LLM_PROVIDER: 'gemini', EMBEDDING_DIMENSIONS: '1536' })).toMatchObject({
      LLM_PROVIDER: 'gemini',
      EMBEDDING_DIMENSIONS: 1536,
    });
  });
});
