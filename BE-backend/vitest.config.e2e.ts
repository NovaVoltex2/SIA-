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
    },
    hookTimeout: 30_000,
  },
});
