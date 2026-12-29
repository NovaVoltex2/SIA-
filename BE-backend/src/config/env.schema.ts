import { z } from 'zod';
import { PRESET_NAMES } from '../ai/provider-presets.js';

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

/** An optional value where an empty string (`KEY=` in .env) means unset. */
const blankAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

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
   * Refuse rights officers and admins until they sign in with a second factor (src/auth/mfa.guard.ts).
   * Unset: on in production, off elsewhere. Anyone who turned it on is asked for a code either way.
   */
  MFA_REQUIRED: blankAsUnset(z.stringbool()),

  /**
   * AES-256-GCM key for sensitive fields at rest (request descriptions, case notes, messages):
   * 32 random bytes, base64 (`openssl rand -base64 32`). Losing it makes that data unreadable.
   */
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, {
      message: 'must be 32 bytes, base64-encoded (openssl rand -base64 32)',
    }),

  // ── AWS (local emulators in development, real AWS in production) ──────────
  // Same code everywhere: only these values change (docs/AWS_MIGRATION_GUIDE.md).
  // Credentials are read by the AWS SDK's default chain (AWS_ACCESS_KEY_ID/… locally,
  // the App Runner instance role in production), never from this schema.
  AWS_REGION: z.string().min(1).default('eu-west-1'),
  /** S3-compatible endpoint (RustFS locally). Unset in production: AWS's regional endpoint. */
  AWS_ENDPOINT_URL_S3: z.url().optional(),
  /** SQS-compatible endpoint (ElasticMQ locally). Unset in production. */
  AWS_ENDPOINT_URL_SQS: z.url().optional(),
  /** Path-style S3 URLs (`endpoint/bucket/key`), needed by local S3 emulators. */
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  /** Private bucket for attachments and knowledge documents. */
  S3_BUCKET_DOCUMENTS: z.string().min(3).default('sia-documents-dev'),
  /** Queue for outgoing notifications (email, SMS, WhatsApp). */
  SQS_QUEUE_URL_NOTIFICATIONS: z.url().default('http://127.0.0.1:9324/000000000000/sia-notifications'),
  /** Queue for background jobs (knowledge ingestion, inbound WhatsApp, follow-ups). */
  SQS_QUEUE_URL_JOBS: z.url().default('http://127.0.0.1:9324/000000000000/sia-jobs'),

  // ── Email: SMTP everywhere (Mailpit locally, Amazon SES SMTP in production) ──
  SMTP_URL: z.url().default('smtp://127.0.0.1:1025'),
  MAIL_FROM: z.string().min(3).default('SIA <no-reply@sia.local>'),

  // ── Staff invites (src/users) ──────────────────────────────────────────────
  /** How long an emailed staff invite link works. The link points at WEB_APP_URL. */
  INVITE_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(72),

  // ── Files (src/files) ──────────────────────────────────────────────────────
  /** An upload not confirmed after this long is expired by the worker and its object deleted. */
  FILES_PENDING_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(24),

  // ── Queues (src/queue) ─────────────────────────────────────────────────────
  /**
   * Run the SQS consumers in this process. The API leaves it off; the worker (`src/worker.ts`)
   * always consumes. Turn it on for the API only to run everything in one process.
   */
  QUEUE_CONSUMERS_ENABLED: z.stringbool().default(false),
  /** Messages handled at the same time, per queue. */
  QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),

  // ── Notifications (src/notifications) ─────────────────────────────────────
  /** The web app, linked from emails. Unset: notifications carry no link; staff invites and password reset answer 503. */
  WEB_APP_URL: blankAsUnset(z.url()),
  /** A pending email/SMS row whose message hasn't been handled after this long is enqueued again. */
  NOTIFICATIONS_SWEEP_AFTER_MINUTES: z.coerce.number().int().min(1).max(1440).default(10),
  /** Africa's Talking SMS. All three unset: SMS rows are `skipped` (logged, not sent). */
  AFRICASTALKING_USERNAME: blankAsUnset(z.string().min(1)),
  AFRICASTALKING_API_KEY: blankAsUnset(z.string().min(1)),
  /** Registered alphanumeric sender id or short code; unset uses Africa's Talking's default. */
  AFRICASTALKING_SENDER_ID: blankAsUnset(z.string().min(1)),

  // ── Follow-ups (src/follow-ups): automatic reminders, run by the worker ───────
  /** A referral still waiting for the student's consent: remind the student after this long. */
  FOLLOW_UP_CONSENT_REMINDER_HOURS: z.coerce.number().int().min(1).max(720).default(48),
  /** A referral sent and not yet accepted: remind the provider's staff after this long. */
  FOLLOW_UP_PROVIDER_REMINDER_HOURS: z.coerce.number().int().min(1).max(720).default(24),
  /** A referral sent and still not accepted: escalate to rights officers and admins (high priority). */
  FOLLOW_UP_REFERRAL_SLA_HOURS: z.coerce.number().int().min(1).max(720).default(48),
  /** The provider asked the student for more information: remind the student after this long. */
  FOLLOW_UP_INFO_REMINDER_HOURS: z.coerce.number().int().min(1).max(720).default(72),
  /** A case in progress with no status change: nudge the provider after this many days. */
  FOLLOW_UP_STALE_CASE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /** A resolved request: ask the student whether the issue is solved after this many days. */
  FOLLOW_UP_RESOLVED_CHECKIN_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /** A request filed with the assistant: check in with the student after this many days. */
  FOLLOW_UP_AGENT_CHECKIN_DAYS: z.coerce.number().int().min(1).max(90).default(3),

  // ── WhatsApp (MVP: self-hosted WuzAPI gateway; see docs/INFRASTRUCTURE_PLAN.md) ──
  // All optional: without WUZAPI_URL and WUZAPI_USER_TOKEN the channel is disabled.
  /** WuzAPI base URL, e.g. http://127.0.0.1:8088 locally, the EC2 private address in AWS. */
  WUZAPI_URL: blankAsUnset(z.url()),
  /** The SIA WuzAPI user's token (sent as the `Token` header). */
  WUZAPI_USER_TOKEN: blankAsUnset(z.string().min(1)),
  /**
   * Key WuzAPI signs webhooks with (`x-hmac-signature`, hex HMAC-SHA256 of the raw body):
   * the same value as WuzAPI's WUZAPI_GLOBAL_HMAC_KEY or the user's /session/hmac/config key.
   * Without it, webhooks are refused in production and accepted with a warning otherwise.
   */
  WUZAPI_WEBHOOK_HMAC_KEY: blankAsUnset(z.string().min(32, 'must be at least 32 characters')),
  /** Inbound messages still unprocessed after this many minutes are enqueued again (sweeper). */
  WHATSAPP_SWEEP_AFTER_MINUTES: z.coerce.number().int().min(1).max(1440).default(5),
  /** Outbound messages per recipient per minute (anti-spam: WuzAPI numbers can be banned). */
  WHATSAPP_MAX_OUTBOUND_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(10),
  /** Outbound messages per minute for the whole number, across every instance. */
  WHATSAPP_MAX_OUTBOUND_GLOBAL_PER_MINUTE: z.coerce.number().int().min(1).max(10000).default(60),

  // ── AI (SIA Intelligence): Gemini in production, a local model or a deterministic fake elsewhere ──
  /**
   * The default chat provider: a preset of src/ai/provider-presets.ts (`gemini`, `ollama`,
   * `openai`, `anthropic`...). Unset: `fake` outside production, `gemini` in production. A super
   * admin can switch it while the app runs (`/admin/ai/routes/chat`).
   */
  LLM_PROVIDER: blankAsUnset(z.enum(PRESET_NAMES)),
  /** Its model. Unset: GEMINI_CHAT_MODEL, OLLAMA_CHAT_MODEL, or the preset's first chat model. */
  LLM_MODEL: blankAsUnset(z.string().min(1)),
  /**
   * Who makes the embeddings (document search) on a new deployment. Unset: the same as
   * LLM_PROVIDER. Stored vectors only match their own model: to change it with documents already
   * ingested, re-index through `/admin/ai/embeddings` instead.
   */
  EMBEDDING_PROVIDER: blankAsUnset(z.enum(PRESET_NAMES)),
  EMBEDDING_MODEL: blankAsUnset(z.string().min(1)),
  /**
   * Comma-separated providers this deployment may send data to, whatever an admin configures.
   * Unset: any outside production, only `gemini` in production. `fake` is never allowed there.
   */
  AI_ALLOWED_PROVIDERS: blankAsUnset(
    z.string().transform((list) => list.split(',').map((name) => name.trim()).filter(Boolean)),
  ),
  /** Provider keys (secrets). Each is only ever sent to its own provider's address. */
  OPENAI_API_KEY: blankAsUnset(z.string().min(1)),
  ANTHROPIC_API_KEY: blankAsUnset(z.string().min(1)),
  GROQ_API_KEY: blankAsUnset(z.string().min(1)),
  MISTRAL_API_KEY: blankAsUnset(z.string().min(1)),
  DEEPSEEK_API_KEY: blankAsUnset(z.string().min(1)),
  OPENROUTER_API_KEY: blankAsUnset(z.string().min(1)),
  COHERE_API_KEY: blankAsUnset(z.string().min(1)),
  TAVILY_API_KEY: blankAsUnset(z.string().min(1)),
  /** Any other server with the OpenAI API (provider name `custom`), up to and including `/v1`. */
  CUSTOM_AI_BASE_URL: blankAsUnset(z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, ''))),
  CUSTOM_AI_API_KEY: blankAsUnset(z.string().min(1)),
  /** Google AI Studio / Gemini API key (secret: Secrets Manager in production). */
  GEMINI_API_KEY: blankAsUnset(z.string().min(1)),
  GEMINI_CHAT_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_EMBEDDING_MODEL: z.string().min(1).default('gemini-embedding-001'),
  /** The Ollama server. It sees (redacted) student messages, so keep it on a machine you control. */
  OLLAMA_BASE_URL: z
    .url({ protocol: /^https?$/ })
    .default('http://127.0.0.1:11434')
    .transform((url) => url.replace(/\/+$/, '')),
  /** Models to `ollama pull` first. */
  OLLAMA_CHAT_MODEL: z.string().min(1).default('qwen3.5:2b'),
  OLLAMA_EMBEDDING_MODEL: z.string().min(1).default('qwen3-embedding:0.6b'),
  /** Context window in tokens (input + output). More needs more memory. */
  OLLAMA_CONTEXT_TOKENS: z.coerce.number().int().min(2048).max(262_144).default(8192),
  /** Each call to a local model is aborted after this long (LLM_TIMEOUT_MS is for the others). */
  OLLAMA_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(120_000),
  /** How long Ollama keeps a model in memory after a call: `10m`, `0` (unload), `-1` (always). */
  OLLAMA_KEEP_ALIVE: z
    .string()
    .regex(/^(-?\d+|\d+(s|m|h))$/, 'must look like 10m, 0 or -1')
    .default('10m'),
  /** Vector size of the embeddings, and of the Atlas Vector Search index on knowledge_chunks. */
  EMBEDDING_DIMENSIONS: z.coerce.number().int().min(8).max(4096).default(768),
  /** Each model call is aborted after this long. */
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  /** Output tokens one call may produce. */
  LLM_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(8192).default(1024),
  /** Estimated input tokens one call may send (retrieved context is trimmed to fit). */
  LLM_MAX_INPUT_TOKENS: z.coerce.number().int().min(256).max(200_000).default(6000),
  /** Estimated tokens (input + output) all calls of one chat turn may use together. */
  LLM_TURN_TOKEN_BUDGET: z.coerce.number().int().min(512).max(1_000_000).default(20_000),
  /**
   * Minimum Atlas vectorSearchScore (cosine mapped to 0..1) for a chunk to count as relevant.
   * Below it the assistant says it doesn't know. Unset: 0.7, or 0.6 for the fake
   * embeddings (llm.config.ts); a re-index can set its own. Tune with `pnpm run eval:rag` on the real evaluation set.
   */
  RAG_MIN_SCORE: blankAsUnset(z.coerce.number().min(0).max(1)),
  /**
   * Earlier messages of the conversation (student and assistant, redacted) the assistant's
   * safety, classify and summary steps see with the latest one, and its document search uses to
   * complete a follow-up question, so "they still haven't paid" is read with what came before.
   * 0 turns it off. The history is also capped in tokens (src/agent/history.ts), so it stays within LLM_MAX_INPUT_TOKENS and the turn budget.
   */
  AGENT_CLASSIFIER_HISTORY_TURNS: z.coerce.number().int().min(0).max(20).default(6),

  THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),

  OBSERVE_APP_KEY: z.string().optional(),
  OBSERVE_APP_SECRET: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;
