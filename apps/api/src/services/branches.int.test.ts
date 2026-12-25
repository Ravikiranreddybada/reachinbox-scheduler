import type { Job } from 'bullmq';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { type DeliveryJobData, emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { processDelivery } from '../workers/emailWorker.js';
import { webhookQueue } from './activity.js';
import { activateCampaign, launchProblems } from './sequence.js';

async function deliver(emailId: string): Promise<void> {
  // Pacing keys from the previous send would hold this one.
  await redis.flushdb();
  const job = {
    data: { emailId } as DeliveryJobData,
    attemptsMade: 0,
    opts: { attempts: 5 },
    updateData: async (data: DeliveryJobData) => void (job.data = data),
    moveToDelayed: async () => undefined,
  };
  await processDelivery(job as unknown as Job<DeliveryJobData, void, 'deliver'>).catch((error) => {
    if (error?.name !== 'DelayedError') throw error;
  });
}
const emailsOf = (campaignId: string) =>
  prisma.email.findMany({ where: { campaignId }, orderBy: { stepPosition: 'asc' } });

/** Adds main-path and branch steps after the two fixture steps. */
async function addSteps(
  campaignId: string,
  rules: Array<{ position: number; branchOn: 'OPENED' | 'CLICKED' | 'REPLIED' }>,
  extra: Array<{ position: number; branch: 'A' | 'B'; body: string }>,
) {
  for (const rule of rules) {
    await prisma.sequenceStep.update({
      where: { campaignId_position: { campaignId, position: rule.position } },
      data: { branchOn: rule.branchOn },
    });
  }
  for (const step of extra) {
    await prisma.sequenceStep.create({
      data: {
        campaignId,
        position: step.position,
        waitDays: 0,
        branch: step.branch,
        variants: { create: { position: 0, subject: '', body: step.body } },
      },
    });
  }
}

beforeEach(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('sequence branches', () => {
  it('moves a lead who opened to branch B', async () => {
    const { campaign } = await createSequence(1, { waitDays: 0 });
    await addSteps(
      campaign.id,
      [{ position: 0, branchOn: 'OPENED' }],
      [
        { position: 2, branch: 'A', body: '<p>Main three</p>' },
        { position: 3, branch: 'B', body: '<p>Branch one</p>' },
      ],
    );
    await activateCampaign(campaign.id);
    const [first] = await emailsOf(campaign.id);
    await deliver(first!.id);
    await prisma.email.update({ where: { id: first!.id }, data: { openedAt: new Date() } });

    const second = (await emailsOf(campaign.id))[1]!;
    expect(second.stepPosition).toBe(1);
    await deliver(second.id);
    const emails = await emailsOf(campaign.id);
    expect(emails.map((row) => [row.stepPosition, row.status])).toEqual([
      [0, 'SENT'],
      [1, 'CANCELLED'],
      [3, 'SCHEDULED'],
    ]);
    expect(emails[1]!.errorMessage).toMatch(/branch B/);
    expect(emails[2]!.body).toContain('Branch one');

    await deliver(emails[2]!.id);
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(lead).toMatchObject({ branch: 'B', status: 'COMPLETED', stepsSent: 2 });
  });

  it('keeps a lead who did not open on the main path', async () => {
    const { campaign } = await createSequence(1, { waitDays: 0 });
    await addSteps(
      campaign.id,
      [{ position: 0, branchOn: 'OPENED' }],
      [{ position: 2, branch: 'B', body: '<p>Branch one</p>' }],
    );
    await activateCampaign(campaign.id);
    await deliver((await emailsOf(campaign.id))[0]!.id);
    await deliver((await emailsOf(campaign.id))[1]!.id);
    const emails = await emailsOf(campaign.id);
    expect(emails.map((row) => [row.stepPosition, row.status])).toEqual([
      [0, 'SENT'],
      [1, 'SENT'],
    ]);
    const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(lead).toMatchObject({ branch: 'A', status: 'COMPLETED' });
  });

  it('sends the branch after the last main step only when its rule is met', async () => {
    const { campaign } = await createSequence(2, { waitDays: 0 });
    await addSteps(
      campaign.id,
      [{ position: 1, branchOn: 'CLICKED' }],
      [{ position: 2, branch: 'B', body: '<p>Clicked</p>' }],
    );
    await activateCampaign(campaign.id);
    for (const email of await emailsOf(campaign.id)) await deliver(email.id);
    const clicker = (await emailsOf(campaign.id)).find((row) => row.stepPosition === 0)!;
    await prisma.email.update({ where: { id: clicker.id }, data: { clickedAt: new Date() } });
    for (const email of (await emailsOf(campaign.id)).filter((row) => row.stepPosition === 1)) {
      await deliver(email.id);
    }
    const branch = (await emailsOf(campaign.id)).filter((row) => row.stepPosition === 2);
    expect(branch).toHaveLength(2);
    for (const email of branch) await deliver(email.id);
    const after = await prisma.email.findMany({
      where: { campaignId: campaign.id, stepPosition: 2 },
      select: { recipient: true, status: true },
    });
    expect(after.find((row) => row.recipient === clicker.recipient)?.status).toBe('SENT');
    expect(after.find((row) => row.recipient !== clicker.recipient)?.status).toBe('CANCELLED');
    const leads = await prisma.campaignLead.findMany({ where: { campaignId: campaign.id } });
    expect(leads.every((row) => row.status === 'COMPLETED')).toBe(true);
  });

  it('blocks a replied branch while stop on reply is on', async () => {
    const { campaign } = await createSequence(1);
    await addSteps(
      campaign.id,
      [{ position: 0, branchOn: 'REPLIED' }],
      [{ position: 2, branch: 'B', body: '<p>B</p>' }],
    );
    const full = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaign.id },
      include: { steps: { include: { variants: true } }, senders: true },
    });
    expect(launchProblems({ ...full, leads: 1 }).join(' ')).toMatch(/Stop on reply/);
  });
});
