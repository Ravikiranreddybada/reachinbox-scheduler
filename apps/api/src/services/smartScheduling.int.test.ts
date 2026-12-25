import type { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { messageIdFor } from '../lib/mailIdentity.js';
import { type DeliveryJobData, emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { processDelivery } from '../workers/emailWorker.js';
import { webhookQueue } from './activity.js';
import { checkCampaignPolicy, deliveryInclude } from './campaignGate.js';
import { ingestMessage } from './inbox.js';
import { activateCampaign } from './sequence.js';

/** One delivery attempt, as BullMQ would run it. */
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

const loaded = (id: string) =>
  prisma.email.findUniqueOrThrow({ where: { id }, include: deliveryInclude });
const lastEvent = (emailId: string) =>
  prisma.emailEvent.findFirst({ where: { emailId }, orderBy: { lastAt: 'desc' } });

beforeEach(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('smart scheduling', () => {
  it('sends in the lead zone and names a holiday as the reason to wait', async () => {
    const { campaign } = await createSequence(1, {
      schedule: {
        timezone: 'UTC',
        days: [1, 2, 3, 4, 5],
        from: '09:00',
        to: '17:00',
        leadTimezone: true,
        holidays: ['US'],
      },
    });
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    await prisma.lead.update({ where: { id: lead.leadId }, data: { location: 'Chicago, IL' } });
    await activateCampaign(campaign.id);
    const email = await loaded(
      (await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } })).id,
    );

    // Monday 2027-01-11 10:00 UTC is 04:00 in Chicago: too early there.
    const early = await checkCampaignPolicy(email, new Date('2027-01-11T10:00:00Z'));
    expect(early).toMatchObject({
      kind: 'defer',
      at: new Date('2027-01-11T15:00:00Z'),
      reason:
        "Waiting: outside the campaign's sending hours in the lead's time zone (America/Chicago).",
    });
    // Thanksgiving noon in Chicago.
    const holiday = await checkCampaignPolicy(email, new Date('2026-11-26T18:00:00Z'));
    expect(holiday).toMatchObject({
      kind: 'defer',
      at: new Date('2026-11-27T15:00:00Z'),
      reason:
        "Waiting: Thanksgiving (US) is a public holiday in the lead's time zone (America/Chicago).",
    });
    // Inside the window in Chicago.
    expect(await checkCampaignPolicy(email, new Date('2027-01-11T16:00:00Z'))).toEqual({
      kind: 'send',
    });
  });

  it('holds the next step after an out-of-office reply with a return date', async () => {
    const { sender, campaign } = await createSequence(1, { waitDays: 0 });
    await activateCampaign(campaign.id);
    const first = await prisma.email.findFirstOrThrow({
      where: { campaignId: campaign.id, stepPosition: 0 },
    });
    await attempt(first.id);
    const second = await prisma.email.findFirstOrThrow({
      where: { campaignId: campaign.id, stepPosition: 1 },
    });
    expect(second.status).toBe('SCHEDULED');

    const back = new Date(Date.now() + 10 * 86_400_000);
    const day = back.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    const reply = (text: string) =>
      ingestMessage(sender, {
        messageId: `<${randomUUID()}@corp0.example>`,
        references: [messageIdFor(first.id, 'me@acme.example')],
        from: { address: first.recipient, name: 'Lead' },
        to: sender.email,
        subject: 'Automatic reply: Hi',
        html: '',
        text,
        date: new Date(),
        hardBounce: false,
        headers: new Map([['auto-submitted', 'auto-replied']]),
      });
    expect(await reply(`I am out of the office until ${day}.`)).toBe('automatic');

    const row = await prisma.campaignLead.findUniqueOrThrow({
      where: { id: first.campaignLeadId! },
    });
    const resumeAt = new Date(
      Date.UTC(back.getUTCFullYear(), back.getUTCMonth(), back.getUTCDate()),
    );
    expect(row.resumeAt).toEqual(resumeAt);
    expect(row.status).toBe('ACTIVE');
    const moved = await prisma.email.findUniqueOrThrow({ where: { id: second.id } });
    expect(moved.scheduledAt.getTime()).toBe(resumeAt.getTime());
    expect((await lastEvent(second.id))?.message).toBe(
      `Moved: the lead's automatic reply says they are back on ${day}.`,
    );

    // A job that fires early only waits again.
    await attempt(second.id);
    const still = await prisma.email.findUniqueOrThrow({ where: { id: second.id } });
    expect(still.status).toBe('SCHEDULED');
    expect((await lastEvent(second.id))?.message).toBe(
      `Waiting: the lead's automatic reply says they are back on ${day}.`,
    );

    // An earlier date from a second auto reply never pulls the step forward.
    const sooner = new Date(Date.now() + 3 * 86_400_000).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
    await reply(`Back on ${sooner}.`);
    const after = await prisma.campaignLead.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.resumeAt).toEqual(resumeAt);
  });

  it('caps the emails a day to one company, but not to a shared domain', async () => {
    const { campaign } = await createSequence(4, { options: { companyDailyCap: 1 } });
    const rows = await prisma.campaignLead.findMany({
      where: { campaignId: campaign.id },
      orderBy: { createdAt: 'asc' },
    });
    const addresses = ['ana@acme.example', 'bo@acme.example', 'cy@gmail.com', 'di@gmail.com'];
    for (const [index, row] of rows.entries()) {
      await prisma.lead.update({ where: { id: row.leadId }, data: { email: addresses[index]! } });
    }
    await activateCampaign(campaign.id);
    const emails = await prisma.email.findMany({ where: { campaignId: campaign.id } });
    for (const email of emails) await attempt(email.id);

    // First emails only: the lead that got one now also has a follow-up waiting.
    const after = await prisma.email.findMany({
      where: { campaignId: campaign.id, stepPosition: 0 },
    });
    const status = Object.fromEntries(after.map((email) => [email.recipient, email.status]));
    expect(status['cy@gmail.com']).toBe('SENT');
    expect(status['di@gmail.com']).toBe('SENT');
    const acme = after.filter((email) => email.recipient.endsWith('@acme.example'));
    expect(acme.map((email) => email.status).sort()).toEqual(['SCHEDULED', 'SENT']);
    const waiting = acme.find((email) => email.status === 'SCHEDULED')!;
    expect((await lastEvent(waiting.id))?.message).toBe(
      'Waiting: the limit of 1 email a day to people at acme.example is reached for today.',
    );
  });

  it('lets only one of two running campaigns email the same lead', async () => {
    const { user, sender, campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    const first = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    // A second campaign that launched at the same moment, so its launch check saw no clash.
    const other = await prisma.campaign.create({
      data: {
        userId: user.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'other',
        name: 'Other',
        kind: 'SEQUENCE',
        status: 'ACTIVE',
        schedule: campaign.schedule as object,
        options: {},
        senders: { create: { senderId: sender.id } },
        steps: {
          create: {
            position: 0,
            variants: { create: { position: 0, subject: 'Hello', body: '<p>Hi</p>' } },
          },
        },
        leads: { create: { leadId: lead.leadId, senderId: sender.id, status: 'ACTIVE' } },
      },
      include: { leads: true },
    });
    const clash = await prisma.email.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        campaignId: other.id,
        campaignLeadId: other.leads[0]!.id,
        stepPosition: 0,
        recipient: first.recipient,
        subject: 'Hello',
        body: '<p>Hi</p>',
        idempotencyKey: randomUUID(),
        scheduledAt: new Date(),
      },
    });

    await attempt(clash.id);
    const skipped = await prisma.email.findUniqueOrThrow({ where: { id: clash.id } });
    expect(skipped.status).toBe('CANCELLED');
    expect(skipped.errorMessage).toBe(
      'Skipped: the lead is already in the running campaign "Sequence".',
    );
    const stopped = await prisma.campaignLead.findUniqueOrThrow({
      where: { id: other.leads[0]!.id },
    });
    expect(stopped.status).toBe('STOPPED');

    await attempt(first.id);
    expect((await prisma.email.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('SENT');
  });
});
