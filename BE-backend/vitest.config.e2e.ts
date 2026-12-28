import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // e2e tests need MongoDB: `docker compose up -d mongo` from the repo root (CI uses a service container).
    env: {
      NODE_ENV: 'test',
      MONGODB_URI:
        process.env.MONGODB_URI ??
        'mongodb://127.0.0.1:27017/sia_test?directConnection=true',
      CORS_ORIGINS: 'http://localhost:5173',
      // Test-only keys (not secrets: they protect nothing outside the tests).
      AUTH_ACCESS_TOKEN_KEY: 'e2e-test-access-token-key-0123456789abcdef',
      DATA_ENCRYPTION_KEY: 'ZTJlLXRlc3QtZGF0YS1rZXktMDEyMzQ1Njc4OWFiY2Q=',
      SWAGGER_ENABLED: 'true',
      // Local AWS emulators (docker-compose.yml; CI runs the same images as services).
      AWS_REGION: 'eu-west-1',
      AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID ?? 'sialocal',
      AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY ?? 'sialocalsecret',
      AWS_ENDPOINT_URL_S3: process.env.AWS_ENDPOINT_URL_S3 ?? 'http://127.0.0.1:9000',
      AWS_ENDPOINT_URL_SQS: process.env.AWS_ENDPOINT_URL_SQS ?? 'http://127.0.0.1:9324',
      S3_FORCE_PATH_STYLE: 'true',
      S3_BUCKET_DOCUMENTS: process.env.S3_BUCKET_DOCUMENTS ?? 'sia-documents-test',
      SQS_QUEUE_URL_NOTIFICATIONS:
        process.env.SQS_QUEUE_URL_NOTIFICATIONS ?? 'http://127.0.0.1:9324/000000000000/sia-notifications-test',
      SQS_QUEUE_URL_JOBS: process.env.SQS_QUEUE_URL_JOBS ?? 'http://127.0.0.1:9324/000000000000/sia-jobs-test',
      // The deterministic fake models (no key, no network); small vectors keep the index cheap.
      LLM_PROVIDER: 'fake',
      EMBEDDING_DIMENSIONS: '256',
      SMTP_URL: process.env.SMTP_URL ?? 'smtp://127.0.0.1:1025',
    },
    hookTimeout: 30_000,
    // Eleven suites share one MongoDB and the emulators in parallel; 5 s is too tight on a busy machine.
    testTimeout: 20_000,
  },
});
