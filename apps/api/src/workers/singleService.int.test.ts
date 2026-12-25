import { type ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createTenant } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';

let server: ChildProcess | undefined;
afterAll(async () => {
  server?.kill('SIGKILL');
  await prisma.$disconnect();
  await redis.quit();
});

describe('single-service mode (RUN_WORKER=true)', () => {
  it('also runs research and AI jobs that were waiting', async () => {
    await redis.flushdb();
    const { user } = await createTenant();
    const lead = await prisma.lead.create({ data: { userId: user.id, email: 'a@example.com' } });
    // A private address is refused at once, so the job ends without using the network.
    await prisma.leadResearch.create({ data: { leadId: lead.id, url: 'https://127.0.0.1/' } });

    const api = path.resolve(__dirname, '../..');
    server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      cwd: api,
      // The test database, Redis and stream transport of this run: never a real .env value.
      env: {
        ...process.env,
        RUN_WORKER: 'true',
        SEARCH_ENABLED: 'false',
        API_PORT: String(20_000 + (process.pid % 10_000)),
      },
      stdio: 'ignore',
    });

    await vi.waitFor(
      async () =>
        expect(
          (await prisma.leadResearch.findUniqueOrThrow({ where: { leadId: lead.id } })).status,
        ).toBe('FAILED'),
      { timeout: 25_000, interval: 200 },
    );
  });
});
