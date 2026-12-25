import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** A real SMTP server, small enough to misbehave on purpose after it has the message. */
// Set up before the imports below: the transport reads its address from env once.
const server = vi.hoisted(() => {
  const net = process.getBuiltinModule('node:net');
  const state = { accepted: 0, afterData: [] as Array<'ok' | 'drop' | 'tempfail'> };
  const tcp = net.createServer((socket) => {
    let inData = false;
    let buffer = '';
    socket.on('error', () => undefined);
    socket.write('220 fake ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          buffer = buffer.slice(end + 5);
          inData = false;
          const mode = state.afterData.shift() ?? 'ok';
          if (mode === 'tempfail') {
            socket.write('451 4.3.0 try again later\r\n');
            continue;
          }
          state.accepted += 1; // the server now has the message...
          if (mode === 'drop') return void socket.destroy(); // ...and the reply is lost
          // Ethereal's reply form: it names the web page that shows the message.
          socket.write('250 Accepted [STATUS=new MSGID=page-of-this-message]\r\n');
          continue;
        }
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const verb = buffer.slice(0, 4).toUpperCase();
        buffer = buffer.slice(end + 2);
        if (verb === 'DATA') {
          inData = true;
          socket.write('354 go ahead\r\n');
        } else if (verb === 'QUIT') socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  const port = 30_000 + (process.pid % 20_000);
  tcp.listen(port, '127.0.0.1');
  Object.assign(process.env, {
    DELIVERY_TRANSPORT: 'smtp',
    ETHEREAL_HOST: '127.0.0.1',
    ETHEREAL_PORT: String(port),
    ETHEREAL_USER: '',
    ETHEREAL_PASSWORD: '',
  });
  return { state, close: () => tcp.close() };
});

import { createCampaign, createTenant } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { keys } from '../lib/keys.js';
import { logger } from '../lib/logger.js';
import { emailQueue, enqueueDeliveries, searchSyncQueue } from '../queues/emailQueue.js';
import { closeTransports } from '../services/transports.js';
import { createDeliveryWorker } from './emailWorker.js';

const worker = createDeliveryWorker();

/** The fake server is not a test server, so the mailbox must send from the owner's address. */
async function ownerTenant() {
  const tenant = await createTenant();
  const sender = await prisma.sender.update({
    where: { id: tenant.sender.id },
    data: { email: tenant.user.email },
  });
  return { ...tenant, sender };
}

async function settled(emailId: string, status: 'SENT' | 'FAILED') {
  await vi.waitFor(
    async () =>
      expect((await prisma.email.findUniqueOrThrow({ where: { id: emailId } })).status).toBe(
        status,
      ),
    { timeout: 20_000, interval: 100 },
  );
  return prisma.email.findUniqueOrThrow({ where: { id: emailId } });
}

beforeAll(async () => {
  await redis.flushdb();
  void worker.run();
});
beforeEach(async () => {
  await redis.flushdb();
  server.state.accepted = 0;
  server.state.afterData = [];
});
afterAll(async () => {
  await worker.close();
  closeTransports();
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('a send with an unknown outcome', () => {
  it('is not sent again when the server has the message and the reply is lost', async () => {
    server.state.afterData = ['drop'];
    const tenant = await ownerTenant();
    const { emails } = await createCampaign(tenant, 1);
    await enqueueDeliveries(emails);

    const row = await settled(emails[0]!.id, 'FAILED');
    // Longer than the first retry backoff, so a queued retry would show up.
    await new Promise((resolve) => setTimeout(resolve, 7_000));

    expect(server.state.accepted).toBe(1);
    expect(row.attempts).toBe(1);
    expect(row.errorMessage).toMatch(/outcome unknown/i);
    // The message may have gone out, so it still counts against the hourly limit.
    expect(await redis.zscore(keys.senderQuota(tenant.user.id, tenant.sender.id), row.id)).not.toBe(
      null,
    );
  });

  it('still retries when the server says it did not take the message', async () => {
    server.state.afterData = ['tempfail'];
    const { emails } = await createCampaign(await ownerTenant(), 1);
    await enqueueDeliveries(emails);

    const row = await settled(emails[0]!.id, 'SENT');
    expect(row.attempts).toBe(2);
    expect(server.state.accepted).toBe(1);
  });
});

describe('the From address on a server that really delivers', () => {
  it('is never used when nobody connected it and it is not the owner', async () => {
    const { emails } = await createCampaign(await createTenant(), 1);
    await enqueueDeliveries(emails);

    const row = await settled(emails[0]!.id, 'FAILED');
    expect(row.errorMessage).toMatch(/not connected/i);
    expect(server.state.accepted).toBe(0);
  });
});

describe('the worker log', () => {
  const loggedPage = async (kind: 'QUICK' | 'SYSTEM') => {
    const info = vi.spyOn(logger, 'info');
    const { campaign, emails } = await createCampaign(await ownerTenant(), 1);
    await prisma.campaign.update({ where: { id: campaign.id }, data: { kind } });
    await enqueueDeliveries(emails);
    await settled(emails[0]!.id, 'SENT');
    const sent = await vi.waitFor(() => {
      const line = info.mock.calls
        .map(([entry]) => entry as { event?: string; emailId?: string; previewUrl?: unknown })
        .find((entry) => entry.event === 'email.sent' && entry.emailId === emails[0]!.id);
      expect(line).toBeDefined();
      return line!;
    });
    info.mockRestore();
    return sent.previewUrl;
  };

  it('names the preview page of normal mail, never of account mail', async () => {
    expect(await loggedPage('QUICK')).toMatch(/page-of-this-message/);
    expect(await loggedPage('SYSTEM')).toBe(false);
  });
});
