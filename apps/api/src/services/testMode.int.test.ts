import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  connectMailbox,
  createCampaign,
  createSequence,
  createTenant,
} from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, enqueueDeliveries, searchSyncQueue } from '../queues/emailQueue.js';
import { createDeliveryWorker } from '../workers/emailWorker.js';
import { preflight } from './preflight.js';

// The integration environment uses the stream transport: nothing is ever delivered.
const worker = createDeliveryWorker();
let server: Server;
let origin: string;
beforeAll(async () => {
  await redis.flushdb();
  ({ server, origin } = startApp());
  void worker.run();
});
afterAll(async () => {
  server.close();
  await worker.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('test mode', () => {
  it('marks an email that reached nobody, before and after it is sent', async () => {
    const tenant = await createTenant();
    const api = await signedIn(origin, tenant.user.id);
    const later = await createCampaign(tenant, 1, {
      scheduledAt: new Date(Date.now() + 3_600_000),
    });
    expect((await api('GET', `/emails/${later.emails[0]!.id}`)).body.reachesNobody).toBe(true);

    const { emails } = await createCampaign(tenant, 1);
    await enqueueDeliveries(emails);
    await vi.waitFor(
      async () =>
        expect(
          (await prisma.email.findUniqueOrThrow({ where: { id: emails[0]!.id } })).status,
        ).toBe('SENT'),
      { timeout: 20_000, interval: 100 },
    );

    const detail = (await api('GET', `/emails/${emails[0]!.id}`)).body;
    expect(detail).toMatchObject({ testDelivery: true, reachesNobody: true });
    expect(detail.sender).toEqual({ email: tenant.sender.email, displayName: null });
    const list = (await api('GET', '/emails?status=SENT')).body.items;
    expect(list[0]).toMatchObject({ id: emails[0]!.id, testDelivery: true });
    expect((await api('GET', '/settings')).body.testMode).toBe(true);
  });

  it('warns in preflight about a mailbox with no login, and only about that one', async () => {
    const { campaign, sender } = await createSequence(1);
    expect((await preflight(campaign.id)).warnings.join(' ')).toContain(
      `${sender.email} is not connected`,
    );

    const connected = await createSequence(1);
    await prisma.campaignSender.deleteMany({ where: { campaignId: connected.campaign.id } });
    const mailbox = await connectMailbox(connected.user.id, 'team@example.org');
    await prisma.campaignSender.create({
      data: { campaignId: connected.campaign.id, senderId: mailbox.id },
    });
    expect((await preflight(connected.campaign.id)).warnings.join(' ')).not.toContain(
      'is not connected',
    );
  });

  it('does not count an unconnected mailbox as set up on Home', async () => {
    const tenant = await createTenant();
    const api = await signedIn(origin, tenant.user.id);
    expect((await api('GET', '/home')).body.accounts).toBe(0);

    await connectMailbox(tenant.user.id, `team-${tenant.sender.id}@example.org`);
    expect((await api('GET', '/home')).body.accounts).toBe(1);
  });
});
