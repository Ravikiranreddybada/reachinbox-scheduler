import type { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { messageIdFor } from '../lib/mailIdentity.js';
import { type DeliveryJobData, emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { processDelivery } from '../workers/emailWorker.js';
import { webhookQueue } from './activity.js';
import { ingestMessage } from './inbox.js';
import { checkBounceSpike } from './mailboxHealth.js';
import { preflight } from './preflight.js';
import { activateCampaign } from './sequence.js';

/** Mailboxes whose SMTP server refuses every message. */
const broken = new Set<string>();
vi.mock('./transports.js', async (original) => {
  const real = await original<typeof import('./transports.js')>();
  return {
    ...real,
    transportFor: async (sender: Parameters<typeof real.transportFor>[0]) => {
      if (broken.has(sender.id)) {
        return {
          sendMail: async () => {
            throw Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' });
          },
        };
      }
      return real.transportFor(sender);
    },
  };
});

let server: Server;
let origin: string;

/** One delivery attempt, as BullMQ would run it. Errors are the retry signal, so they are kept. */
async function attempt(emailId: string): Promise<void> {
  await redis.flushdb();
  const job = {
    data: { emailId } as DeliveryJobData,
    attemptsMade: 0,
    opts: { attempts: 5 },
    updateData: async (data: DeliveryJobData) => void (job.data = data),
    moveToDelayed: async () => undefined,
  };
  await processDelivery(job as unknown as Job<DeliveryJobData, void, 'deliver'>).catch(
    () => undefined,
  );
}

beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  broken.clear();
  await redis.flushdb();
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

const sentEmails = (
  base: { userId: string; senderId: string; campaignId: string },
  count: number,
  extra: (index: number) => object = () => ({}),
) =>
  prisma.email.createMany({
    data: Array.from({ length: count }, (_, index) => ({
      ...base,
      recipient: `${randomUUID()}@corp.example`,
      subject: 'Hi',
      status: 'SENT' as const,
      scheduledAt: new Date(),
      sentAt: new Date(),
      idempotencyKey: randomUUID(),
      ...extra(index),
    })),
  });

describe('auto quarantine', () => {
  it('pauses a mailbox after failed attempts in a row, once, and a person resumes it', async () => {
    const { user, sender, campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
    broken.add(sender.id);
    for (let index = 0; index < 4; index += 1) await attempt(email.id);
    expect((await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } })).active).toBe(true);
    await attempt(email.id);

    const paused = await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } });
    expect(paused).toMatchObject({ active: false, failStreak: 5 });
    expect(paused.quarantineReason).toMatch(
      /^5 send attempts in a row failed\. Last error: Connection refused/,
    );
    await vi.waitFor(async () =>
      expect(
        await prisma.notification.count({ where: { userId: user.id, type: 'sender.quarantined' } }),
      ).toBe(1),
    );

    // While it is paused, the gate holds the email and says why; nothing more is counted.
    await attempt(email.id);
    const waiting = await prisma.emailEvent.findFirst({
      where: { emailId: email.id, kind: 'waiting' },
      orderBy: { lastAt: 'desc' },
    });
    expect(waiting?.message).toMatch(/^Waiting: SupMail paused the mailbox /);
    expect((await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } })).failStreak).toBe(
      5,
    );
    expect(await prisma.senderIncident.count({ where: { senderId: sender.id } })).toBe(1);

    const api = await signedIn(origin, user.id);
    expect((await api('PATCH', `/senders/${sender.id}`, { active: true })).status).toBe(200);
    const resumed = await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } });
    expect(resumed).toMatchObject({
      active: true,
      failStreak: 0,
      quarantinedAt: null,
      quarantineReason: null,
    });
    const incidents = await api('GET', `/senders/${sender.id}/incidents`);
    expect(incidents.body.items.map((row: { kind: string }) => row.kind)).toEqual([
      'resumed',
      'quarantined',
    ]);
    expect(incidents.body.items[0].detail).toBe('Resumed by a person after SupMail paused it.');
  });

  it('a sent email ends the failure streak', async () => {
    const { sender, campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
    await prisma.sender.update({ where: { id: sender.id }, data: { failStreak: 3 } });
    await attempt(email.id);
    expect((await prisma.email.findUniqueOrThrow({ where: { id: email.id } })).status).toBe('SENT');
    expect((await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } })).failStreak).toBe(
      0,
    );
  });

  it('pauses a mailbox on a bounce spike, not on a few bounces among many sends', async () => {
    const { user, sender, campaign } = await createSequence(0);
    const base = { userId: user.id, senderId: sender.id, campaignId: campaign.id };
    await sentEmails(base, 95);
    await sentEmails(base, 5, () => ({ bouncedAt: new Date() }));
    await checkBounceSpike(sender.id);
    // 5 of 100 is 5%, under the 10% limit.
    expect((await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } })).active).toBe(true);
    await sentEmails(base, 10, () => ({ bouncedAt: new Date() }));
    await checkBounceSpike(sender.id);
    const paused = await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } });
    expect(paused.active).toBe(false);
    expect(paused.quarantineReason).toMatch(/^15 of its last 110 emails bounced in 24 hours/);
  });
});

describe('mailbox list, bulk actions and scores', () => {
  it('changes many mailboxes and reports each refusal', async () => {
    const { user, sender } = await createTenant();
    const fresh = await prisma.sender.create({
      data: { userId: user.id, email: 'fresh@corp.example' },
    });
    const campaign = await prisma.campaign.create({
      data: { userId: user.id, idempotencyKey: randomUUID(), payloadHash: 'x', kind: 'QUICK' },
    });
    await prisma.email.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        campaignId: campaign.id,
        recipient: 'someone@corp.example',
        subject: 'Hi',
        scheduledAt: new Date(),
        idempotencyKey: randomUUID(),
      },
    });
    const api = await signedIn(origin, user.id);
    const ids = [sender.id, fresh.id];

    const tagged = await api('POST', '/senders/bulk', { action: 'tag', ids, tag: ' Sales ' });
    expect(tagged.body).toMatchObject({ done: 2, failed: 0 });
    expect((await prisma.sender.findUniqueOrThrow({ where: { id: fresh.id } })).tags).toEqual([
      'sales',
    ]);

    const limited = await api('POST', '/senders/bulk', { action: 'limit', ids, dailyLimit: 40 });
    expect(limited.body.done).toBe(2);

    const paused = await api('POST', '/senders/bulk', { action: 'pause', ids });
    expect(paused.body.done).toBe(2);
    expect(
      await prisma.senderIncident.count({ where: { senderId: { in: ids }, kind: 'paused' } }),
    ).toBe(2);

    const removed = await api('POST', '/senders/bulk', { action: 'delete', ids });
    expect(removed.body).toMatchObject({ done: 1, failed: 1 });
    const refused = removed.body.results.find((row: { id: string }) => row.id === sender.id);
    expect(refused.error).toMatch(/history/);

    // Another workspace's mailbox is not found, and not changed.
    const other = await createTenant('other');
    const intruder = await api('POST', '/senders/bulk', {
      action: 'pause',
      ids: [other.sender.id],
    });
    expect(intruder.body).toMatchObject({ done: 0, failed: 1 });
    const untouched = await prisma.sender.findUniqueOrThrow({ where: { id: other.sender.id } });
    expect(untouched.active).toBe(true);
  });

  it('shows the measured parts of the health score', async () => {
    const { user, sender, campaign } = await createSequence(0);
    const base = { userId: user.id, senderId: sender.id, campaignId: campaign.id };
    await sentEmails(base, 38, (index) => ({
      bouncedAt: index < 2 ? new Date() : null,
      repliedAt: index === 5 ? new Date() : null,
    }));
    await sentEmails(base, 2, () => ({ status: 'FAILED', sentAt: null }));
    const api = await signedIn(origin, user.id);
    const row = (await api('GET', '/senders')).body.items[0];
    // 2 bounces of 40 is 5% (25 points); 2 errors of 40 is 5% (13 points).
    expect(row.healthSample).toBe(40);
    expect(row.health).toBe(62);
    const bounces = row.healthParts.find((part: { key: string }) => part.key === 'bounces');
    expect(bounces.value).toBe('2 of 40 (5.0%)');
  });
});

describe('spam reports and mail hosts', () => {
  it('suppresses the recipient of a feedback-loop report and stops the lead', async () => {
    const { user, sender, campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
    await attempt(email.id);
    const result = await ingestMessage(sender, {
      messageId: `<${randomUUID()}@fbl.example>`,
      references: [],
      from: { address: 'feedback@fbl.example', name: 'Feedback Loop' },
      to: sender.email,
      subject: 'Complaint about message',
      html: '',
      text: `Feedback-Type: abuse\nMessage-ID: ${messageIdFor(email.id, 'me@acme.example')}`,
      date: new Date(),
      hardBounce: false,
      headers: new Map([['content-type', 'multipart/report; report-type=feedback-report']]),
    });
    expect(result).toBe('complaint');
    const suppression = await prisma.suppression.findFirstOrThrow({ where: { userId: user.id } });
    expect(suppression).toMatchObject({ email: email.recipient, reason: 'COMPLAINT' });
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(lead.status).toBe('STOPPED');
  });

  it('skips leads by mail host in preflight and at launch, with the same reason', async () => {
    const { campaign } = await createSequence(2, { options: { skipProviders: ['gateway'] } });
    const now = new Date();
    for (const fact of [
      { domain: 'corp0.example', provider: 'other', gateway: 'Mimecast' },
      { domain: 'corp1.example', provider: 'google', gateway: null },
    ]) {
      await prisma.mailDomain.upsert({
        where: { domain: fact.domain },
        create: { ...fact, hasMx: true, checkedAt: now },
        update: { ...fact, hasMx: true, checkedAt: now },
      });
    }
    const check = await preflight(campaign.id);
    expect(check.skippedByReason).toEqual({ provider: 1 });
    expect(check.skipped[0]!.message).toBe(
      'Skipped: corp0.example is filtered by Mimecast, which this campaign leaves out.',
    );
    expect(check.hosts).toMatchObject({ google: 1, gateways: [] });
    await activateCampaign(campaign.id);
    const skipped = await prisma.campaignLead.findFirstOrThrow({
      where: { campaignId: campaign.id, lead: { email: { endsWith: '@corp0.example' } } },
    });
    expect(skipped).toMatchObject({ status: 'STOPPED', stopReason: check.skipped[0]!.message });
  });
});
