import type { Job } from 'bullmq';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { keys } from '../lib/keys.js';
import { type DeliveryJobData, emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { processDelivery } from '../workers/emailWorker.js';
import { webhookQueue } from './activity.js';
import { chargeDaily } from './dailyQuota.js';
import { reconcileDeliveryQueue } from './recovery.js';
import {
  activateCampaign,
  pauseCampaign,
  publishScheduled,
  rerenderPending,
  scheduleNewLeads,
} from './sequence.js';
import { variantStatsFor } from './analytics.js';
import { takeCampaignSlot } from './campaignGap.js';
import { deliveryInclude } from './campaignGate.js';
import { suppressRecipient } from './suppressions.js';

/** Runs the processor directly, so each test controls exactly when a send happens. */
async function deliver(emailId: string): Promise<number | null> {
  let delayedTo: number | null = null;
  const job = {
    data: { emailId } as DeliveryJobData,
    attemptsMade: 0,
    opts: { attempts: 5 },
    updateData: async (data: DeliveryJobData) => void (job.data = data),
    moveToDelayed: async (at: number) => void (delayedTo = at),
  };
  await processDelivery(job as unknown as Job<DeliveryJobData, void, 'deliver'>).catch((error) => {
    if (error?.name !== 'DelayedError') throw error;
  });
  return delayedTo;
}
const emailsOf = (campaignId: string) =>
  prisma.email.findMany({
    where: { campaignId },
    orderBy: [{ stepPosition: 'asc' }, { recipient: 'asc' }],
  });

const statusOf = async (id: string) =>
  (await prisma.campaign.findUniqueOrThrow({ where: { id } })).status;

beforeEach(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('sequence engine', () => {
  it('launches once when two requests race, with personalised text', async () => {
    const { campaign } = await createSequence(3);
    await Promise.all([activateCampaign(campaign.id), activateCampaign(campaign.id)]);
    const emails = await emailsOf(campaign.id);
    expect(emails).toHaveLength(3);
    expect(emails[0]).toMatchObject({ subject: 'Hi Lead0', body: '<p>One Acme</p>' });
    expect(await emailQueue.getJobState(emails[0]!.id)).not.toBe('unknown');
  });

  it('creates the follow-up with the SENT record, in the same thread, once', async () => {
    const { campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    const [first] = await emailsOf(campaign.id);
    await deliver(first!.id);
    // A crash after SMTP: the receipt exists and the row is not SENT yet.
    await prisma.email.update({ where: { id: first!.id }, data: { status: 'SCHEDULED' } });
    expect(await redis.exists(keys.deliveryReceipt(first!.id))).toBe(1);
    await deliver(first!.id);

    const emails = await emailsOf(campaign.id);
    expect(emails.map((row) => [row.stepPosition, row.status])).toEqual([
      [0, 'SENT'],
      [1, 'SCHEDULED'],
    ]);
    expect(emails[1]).toMatchObject({
      subject: 'Re: Hi Lead0',
      inReplyTo: emails[0]!.providerMessageId,
    });
    const waitDays = (emails[1]!.scheduledAt.getTime() - Date.now()) / 86_400_000;
    expect(waitDays).toBeGreaterThan(1.9);
  });

  it('completes the campaign after the last step', async () => {
    const { campaign } = await createSequence(1, { waitDays: 0 });
    await activateCampaign(campaign.id);
    await deliver((await emailsOf(campaign.id))[0]!.id);
    await redis.flushdb();
    await deliver((await emailsOf(campaign.id))[1]!.id);
    expect(await prisma.campaign.findUnique({ where: { id: campaign.id } })).toMatchObject({
      status: 'COMPLETED',
    });
  });

  it('keeps a pause through a reconcile and a late job, then resumes', async () => {
    const { campaign } = await createSequence(2);
    await activateCampaign(campaign.id);
    await pauseCampaign(campaign.id);
    const [first] = await emailsOf(campaign.id);

    // Other tests leave rows too, so check this campaign's job and not the total.
    await reconcileDeliveryQueue();
    expect(await emailQueue.getJobState(first!.id)).toBe('unknown');
    await deliver(first!.id);
    expect((await emailsOf(campaign.id)).every((row) => row.status === 'SCHEDULED')).toBe(true);

    await activateCampaign(campaign.id);
    expect(await emailsOf(campaign.id)).toHaveLength(2);
    expect(await emailQueue.getJobState(first!.id)).not.toBe('unknown');
  });

  it('publishes again after a finished job with the same ID', async () => {
    const { campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    await publishScheduled(campaign.id);
    await publishScheduled(campaign.id);
    expect(
      await emailQueue
        .getDelayedCount()
        .then(async (n) => n + (await emailQueue.getWaitingCount())),
    ).toBe(1);
  });

  it('moves an email outside the window without using hourly quota', async () => {
    const { campaign, user, sender } = await createSequence(1);
    await activateCampaign(campaign.id);
    const closedToday = [0, 1, 2, 3, 4, 5, 6].filter((day) => day !== new Date().getUTCDay());
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { schedule: { timezone: 'UTC', days: closedToday, from: '09:00', to: '10:00' } },
    });
    const [email] = await emailsOf(campaign.id);
    const at = await deliver(email!.id);
    expect(at).toBeGreaterThan(Date.now());
    expect(await redis.zcard(keys.senderQuota(user.id, sender.id))).toBe(0);
    const [moved] = await emailsOf(campaign.id);
    expect(moved!.scheduledAt.getUTCHours()).toBe(9);
    expect(moved!.status).toBe('SCHEDULED');
  });

  it('plans and enforces the daily limit', async () => {
    const { campaign } = await createSequence(3, { options: { dailyLimit: 1 } });
    await activateCampaign(campaign.id);
    const emails = await prisma.email.findMany({
      where: { campaignId: campaign.id },
      orderBy: { scheduledAt: 'asc' },
    });
    expect(new Set(emails.map((row) => row.scheduledAt.toISOString().slice(0, 10))).size).toBe(3);
    await deliver(emails[0]!.id);
    // Run too early on purpose: the gate must still hold the second email back.
    expect(await deliver(emails[1]!.id)).toBeGreaterThan(Date.now());
    const sent = await prisma.email.count({ where: { campaignId: campaign.id, status: 'SENT' } });
    expect(sent).toBe(1);
  });

  it('never goes over a daily limit when workers race', async () => {
    const charge = [{ scope: 'campaign:race', day: '2026-12-23', limit: 5 }];
    const results = await Promise.all(
      Array.from({ length: 15 }, (_, index) => chargeDaily(`race-${index}`, charge)),
    );
    expect(results.filter((full) => full === null)).toHaveLength(5);
    // A retry of a charged email is free.
    const winner = results.findIndex((full) => full === null);
    expect(await chargeDaily(`race-${winner}`, charge)).toBeNull();
  });

  it('does not send a follow-up after a reply', async () => {
    const { campaign } = await createSequence(1, { waitDays: 0 });
    await activateCampaign(campaign.id);
    await deliver((await emailsOf(campaign.id))[0]!.id);
    await prisma.campaignLead.updateMany({
      where: { campaignId: campaign.id },
      data: { status: 'REPLIED', repliedAt: new Date() },
    });
    await redis.flushdb();
    await deliver((await emailsOf(campaign.id))[1]!.id);
    expect((await emailsOf(campaign.id))[1]!.status).toBe('CANCELLED');
  });

  it('ends the sequence when the lead unsubscribes', async () => {
    const { campaign, user } = await createSequence(2);
    await activateCampaign(campaign.id);
    await suppressRecipient(user.id, 'lead0@corp0.example', 'UNSUBSCRIBE');
    const emails = await emailsOf(campaign.id);
    expect(emails.map((row) => row.status)).toEqual(['CANCELLED', 'SCHEDULED']);
    const lead = await prisma.campaignLead.findFirst({
      where: { campaignId: campaign.id, lead: { email: 'lead0@corp0.example' } },
    });
    expect(lead!.status).toBe('UNSUBSCRIBED');
  });

  it('skips a blocked domain', async () => {
    const { campaign, user } = await createSequence(1);
    await activateCampaign(campaign.id);
    await prisma.blockedDomain.create({ data: { userId: user.id, domain: 'corp0.example' } });
    const [email] = await emailsOf(campaign.id);
    await deliver(email!.id);
    expect((await emailsOf(campaign.id))[0]!.status).toBe('CANCELLED');
  });

  it('refuses to launch an incomplete campaign and leaves it a draft', async () => {
    const { campaign } = await createSequence(0);
    await expect(activateCampaign(campaign.id)).rejects.toThrow('Add at least one lead');
    expect(await prisma.campaign.findUnique({ where: { id: campaign.id } })).toMatchObject({
      status: 'DRAFT',
    });
  });

  it('finishes a campaign whose only lead was suppressed before launch', async () => {
    const { campaign, user } = await createSequence(1);
    await suppressRecipient(user.id, 'lead0@corp0.example', 'UNSUBSCRIBE');
    await prisma.campaignLead.updateMany({
      where: { campaignId: campaign.id },
      data: { status: 'PENDING' },
    });
    await activateCampaign(campaign.id);
    // Launch skips the lead up front (the same check preflight shows), so nothing is queued.
    expect(await emailsOf(campaign.id)).toHaveLength(0);
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(lead).toMatchObject({
      status: 'UNSUBSCRIBED',
      stopReason: expect.stringMatching(/suppression list/),
    });
    expect(await statusOf(campaign.id)).toBe('COMPLETED');
  });

  it('completes on resume when nothing is left', async () => {
    const { campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    await pauseCampaign(campaign.id);
    await prisma.campaignLead.updateMany({
      where: { campaignId: campaign.id },
      data: { status: 'REPLIED' },
    });
    await prisma.email.updateMany({
      where: { campaignId: campaign.id },
      data: { status: 'CANCELLED' },
    });
    await activateCampaign(campaign.id);
    expect(await statusOf(campaign.id)).toBe('COMPLETED');
  });

  it('waits while the email account is paused', async () => {
    const { campaign, sender } = await createSequence(1);
    await activateCampaign(campaign.id);
    await prisma.sender.update({ where: { id: sender.id }, data: { active: false } });
    const [email] = await emailsOf(campaign.id);
    expect(await deliver(email!.id)).toBeGreaterThan(Date.now());
    expect((await emailsOf(campaign.id))[0]!.status).toBe('SCHEDULED');
  });

  it('keeps the gap when many emails are due at once', async () => {
    const { campaign } = await createSequence(4, { schedule: { gapMinutes: 5 } });
    await activateCampaign(campaign.id);
    const now = new Date();
    const emails = await prisma.email.findMany({
      where: { campaignId: campaign.id },
      include: deliveryInclude,
    });
    const closes = now.getTime() + 60 * 60_000;
    const slots = await Promise.all(
      emails.map((email) => takeCampaignSlot(email, 300_000, closes, now.getTime())),
    );
    const waits = slots.map((slot) => (slot ? slot - now.getTime() : 0)).sort((a, b) => a - b);
    expect(waits).toEqual([0, 300_000, 600_000, 900_000]);
    // The holder of a slot passes when its time comes, and a late window does not move the cursor.
    const second = emails[slots.indexOf(now.getTime() + 300_000)]!;
    expect(await takeCampaignSlot(second, 300_000, closes, now.getTime() + 300_000)).toBe(0);
    const outside = { ...second, id: 'outside-1' };
    const first = await takeCampaignSlot(outside, 300_000, now.getTime() + 1, now.getTime());
    const again = await takeCampaignSlot(
      { ...outside, id: 'outside-2' },
      300_000,
      now.getTime() + 1,
      now.getTime(),
    );
    expect(again).toBe(first);
  });

  it('does not send a deleted step, and keeps statistics of kept variants', async () => {
    const { campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    await deliver((await emailsOf(campaign.id))[0]!.id);
    await pauseCampaign(campaign.id);
    await prisma.sequenceStep.deleteMany({ where: { campaignId: campaign.id, position: 1 } });
    await rerenderPending(campaign.id);
    const emails = await emailsOf(campaign.id);
    expect(emails.map((row) => row.status)).toEqual(['SENT', 'CANCELLED']);
    expect(await variantStatsFor(campaign.id)).toContainEqual(
      expect.objectContaining({ variantId: emails[0]!.variantId, sent: 1 }),
    );
  });

  it('schedules leads added later without touching queued jobs', async () => {
    const { campaign, user } = await createSequence(1);
    await activateCampaign(campaign.id);
    const [first] = await emailsOf(campaign.id);
    const job = await emailQueue.getJob(first!.id);
    await prisma.campaignLead.create({
      data: {
        campaign: { connect: { id: campaign.id } },
        lead: {
          create: {
            userId: user.id,
            email: 'late@corp9.example',
            firstName: 'Late',
            company: 'Nine',
          },
        },
      },
    });
    await Promise.all([scheduleNewLeads(campaign.id), scheduleNewLeads(campaign.id)]);
    expect(await emailsOf(campaign.id)).toHaveLength(2);
    expect((await emailQueue.getJob(first!.id))!.timestamp).toBe(job!.timestamp);
  });
});
