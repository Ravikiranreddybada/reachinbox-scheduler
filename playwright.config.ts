import { defineConfig } from '@playwright/test';

// The browser test runs the real API (with its workers) and the built web app against a
// throwaway schema, with the stream transport, so no email can leave the machine.
const database = new URL(
  process.env.TEST_DATABASE_URL ?? 'postgresql://reachinbox:reachinbox@localhost:5432/reachinbox',
);
database.searchParams.set('schema', 'e2e');
const redis = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 1,
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure' },
  webServer: [
    {
      command:
        'pnpm --filter @supmail/api exec prisma migrate deploy --schema prisma/schema.prisma && pnpm --filter @supmail/api exec tsx src/server.ts',
      url: 'http://localhost:4000/health/live',
      reuseExistingServer: false,
      env: {
        NODE_ENV: 'test',
        API_PORT: '4000',
        WEB_ORIGIN: 'http://localhost:3000',
        DATABASE_URL: database.href,
        REDIS_URL: redis,
        SESSION_SECRET: 'e2e-test-secret-with-at-least-32-characters',
        DATA_ENCRYPTION_KEY: 'dGVzdC1vbmx5LWtleS0zMi1ieXRlcy1sb25nLTEyMzQ=',
        DELIVERY_TRANSPORT: 'stream',
        RUN_WORKER: 'true',
        SEARCH_ENABLED: 'false',
        GEMINI_API_KEY: '',
        MIN_SEND_INTERVAL_MS: '1000',
      },
    },
    {
      // Built here, with the API address set, so a local env file cannot point it elsewhere.
      command: 'pnpm --filter @supmail/web build && pnpm --filter @supmail/web start',
      url: 'http://localhost:3000/signin',
      reuseExistingServer: false,
      timeout: 240_000,
      env: { NEXT_PUBLIC_API_URL: 'http://localhost:4000', API_PROXY_TARGET: '' },
    },
  ],
});
