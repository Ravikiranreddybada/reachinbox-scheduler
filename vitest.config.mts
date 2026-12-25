import { defineConfig } from 'vitest/config';

// Each integration run migrates a fresh, uniquely named schema and drops only
// that schema afterwards, so no existing database is ever reset.
const testSchema = `it_${Date.now()}`;
const baseTestDatabase =
  process.env.TEST_DATABASE_URL ?? 'postgresql://reachinbox:reachinbox@localhost:5432/reachinbox';
process.env.INTEGRATION_DATABASE_URL = `${baseTestDatabase.split('?')[0]}?schema=${testSchema}`;
process.env.INTEGRATION_SCHEMA = testSchema;

/**
 * Two suites:
 *  - unit: pure logic with mocked infrastructure, runs anywhere in milliseconds;
 *  - integration: real PostgreSQL and Redis (docker compose), proves the
 *    concurrency claims (atomic quotas, single-winner claims, no duplicate send).
 * Integration uses its own schema and Redis DB 15, so dev data is untouched.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['apps/**/*.test.ts'],
          exclude: ['**/*.int.test.ts', '**/node_modules/**', '**/dist/**', '**/.next/**'],
          // Some unit tests load the env config: give it a throwaway key so the suite
          // runs the same with or without a local .env (CI has none).
          env: { DATA_ENCRYPTION_KEY: 'dGVzdC1vbmx5LWtleS0zMi1ieXRlcy1sb25nLTEyMzQ=' },
        },
      },
      {
        test: {
          name: 'integration',
          include: ['apps/**/*.int.test.ts'],
          exclude: ['**/node_modules/**'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
          globalSetup: ['apps/api/test/integration.setup.ts'],
          env: {
            NODE_ENV: 'test',
            LOG_LEVEL: 'fatal',
            DATABASE_URL: process.env.INTEGRATION_DATABASE_URL,
            REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
            SESSION_SECRET: 'integration-test-secret-with-32-plus-chars',
            // Fixed throwaway key (32 bytes, base64) for tests only.
            DATA_ENCRYPTION_KEY: 'dGVzdC1vbmx5LWtleS0zMi1ieXRlcy1sb25nLTEyMzQ=',
            // No server AI key: tests never call Gemini, even when .env has a real key.
            GEMINI_API_KEY: '',
            ENQUEUE_HORIZON_MS: '3600000',
            DELIVERY_TRANSPORT: 'stream',
            MIN_SEND_INTERVAL_MS: '1000',
            MAX_EMAILS_PER_HOUR_PER_SENDER: '10',
            MAX_EMAILS_PER_HOUR_PER_TENANT: '25',
            MAX_EMAILS_PER_HOUR_GLOBAL: '60',
            WORKER_CONCURRENCY: '8',
          },
        },
      },
    ],
  },
});
