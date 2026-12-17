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
      // Test-only signing key (not a secret: it signs nothing outside the tests).
      AUTH_ACCESS_TOKEN_KEY: 'e2e-test-access-token-key-0123456789abcdef',
      SWAGGER_ENABLED: 'true',
    },
    hookTimeout: 30_000,
  },
});
