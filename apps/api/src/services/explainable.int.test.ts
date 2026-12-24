import type { EmailStatus } from '@prisma/client';
import type { Job } from 'bullmq';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSequence } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { type DeliveryJobData, emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { processDelivery } from '../workers/emailWorker.js';
import { webhookQueue } from './activity.js';
import { activateCampaign, pauseCampaign } from './sequence.js';

/** A recipient that starts with "fail" gets a real-looking hard bounce from the "server". */
vi.mock('./transports.js', async (original) => {
  const real = await original<typeof import('./transports.js')>();
  return {
    ...real,
    transportFor: async (sender: Parameters<typeof real.transportFor>[0]) => {
      const transport = await real.transportFor(sender);
      return {
        sendMail: async (message: { to: string }) => {
          if (String(message.to).startsWith('fail')) {
            throw Object.assign(
              new Error("Can't send mail - all recipients were rejected: 550 5.1.1 User unknown"),
              { responseCode: 550, response: '550 5.1.1 <fail@corp2.example>: User unknown' },
            );
          }
          return transport.sendMail(message as never);
        },
      };
    },
  };
});

let server: Server;
let origin: string;

async function deliver(emailId: string): Promise<void> {
  // Each call is a fresh send: no pacing slot left over from the one before.
  await redis.flushdb();
  const job = {
    data: { emailId } as DeliveryJobData,
    attemptsMade: 0,
    opts: { attempts: 5 },
    updateData: async (data: DeliveryJobData) => void (job.data = data),
    moveToDelayed: async () => undefined,
  };
  await processDelivery(job as unknown as Job<DeliveryJobData, void, 'deliver'>).catch((error) => {
    // A delay or a permanent SMTP failure ends the job; the row already says why.
    if (error?.name === 'DelayedError' || error?.name === 'UnrecoverableError') return;
    throw error;
  });
}

/**
 * The property the timeline promises: one status event per status change.
 * The first event is the insert; each next one starts where the last ended;
 * the last one is the row's current status.
 */
async function expectOneEventPerChange(campaignId: string) {
  const emails = await prisma.email.findMany({
    where: { campaignId },
    include: { events: { where: { kind: 'status' }, orderBy: [{ at: 'asc' }, { id: 'asc' }] } },
  });
  expect(emails.length).toBeGreaterThan(0);
  for (const email of emails) {
    const statuses = email.events.map((event) => event.status);
    expect(email.events[0]!.fromStatus).toBeNull();
    for (let i = 1; i < email.events.length; i++) {
      expect(email.events[i]!.fromStatus).toBe(statuses[i - 1]);
      expect(email.events[i]!.status).not.toBe(statuses[i - 1]);
    }
    expect(statuses.at(-1)).toBe(email.status);
  }
  return emails;
}

beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('email timeline', () => {
  it('writes one event for every status change, on every path', async () => {
    const { user, campaign } = await createSequence(3);
    const third = await prisma.lead.findFirstOrThrow({
      where: { userId: user.id, email: 'lead2@corp2.example' },
    });
    await prisma.lead.update({ where: { id: third.id }, data: { email: 'fail@corp2.example' } });
    const call = await signedIn(origin, user.id);
    expect((await call('POST', `/campaigns/${campaign.id}/launch`)).status).toBe(200);
    const firsts = await prisma.email.findMany({
      where: { campaignId: campaign.id, stepPosition: 0 },
    });
    const byRecipient = (to: string) => firsts.find((row) => row.recipient === to)!;
    const sent = byRecipient('lead0@corp0.example');
    const cancelled = byRecipient('lead1@corp1.example');
    const failed = byRecipient('fail@corp2.example');

    // Sent: SCHEDULED -> PROCESSING -> SENT, plus the server's reply. Step 2 is created.
    await deliver(sent.id);
    // Cancelled by the user.
    expect((await call('POST', `/emails/${cancelled.id}/cancel`)).status).toBe(200);
    // Hard bounce, then a retry by the user, then the worker cancels it (now suppressed).
    await deliver(failed.id);
    expect((await call('POST', `/emails/${failed.id}/retry`)).status).toBe(200);
    await deliver(failed.id);

    const emails = await expectOneEventPerChange(campaign.id);
    const history = (id: string) =>
      emails.find((row) => row.id === id)!.events.map((event) => event.status as EmailStatus);
    expect(history(sent.id)).toEqual(['SCHEDULED', 'PROCESSING', 'SENT']);
    expect(history(cancelled.id)).toEqual(['SCHEDULED', 'CANCELLED']);
    expect(history(failed.id)).toEqual([
      'SCHEDULED',
      'PROCESSING',
      'FAILED',
      'SCHEDULED',
      'CANCELLED',
    ]);
    // The follow-up created by the send has its own first event.
    expect(emails.some((row) => row.stepPosition === 1 && row.events.length === 1)).toBe(true);

    const detail = await call('GET', `/emails/${sent.id}`);
    const kinds = detail.body.events.map((event: { kind: string }) => event.kind);
    expect(kinds).toEqual(['status', 'status', 'server_reply', 'status']);
    // The stream transport gives no reply line, so the page says it was accepted.
    expect(detail.body.events[2]).toMatchObject({ message: null, explanation: null });

    // The bounce reads in plain words on the server's reply.
    const replies = await prisma.emailEvent.findMany({
      where: { emailId: failed.id, kind: 'server_reply' },
    });
    expect(replies).toHaveLength(1);
    expect(replies[0]!.message).toContain('User unknown');
    expect(replies[0]!.details).toMatchObject({ code: 550, willRetry: false });
    const view = await call('GET', `/emails/${failed.id}`);
    const reply = view.body.events.find((event: { kind: string }) => event.kind === 'server_reply');
    expect(reply.explanation.summary).toMatch(/does not exist/);
  });

  it('records why an email waits, and a repeated wait stays one line', async () => {
    const { campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    await pauseCampaign(campaign.id);
    const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
    await deliver(email.id);
    await deliver(email.id);
    const held = await prisma.emailEvent.findMany({ where: { emailId: email.id, kind: 'held' } });
    expect(held).toHaveLength(1);
    expect(held[0]!.count).toBe(2);
    expect(held[0]!.message).toMatch(/^Held: the campaign is paused/);
  });
});

describe('preflight', () => {
  it('shows exactly what launch then does, lead by lead', async () => {
    const { user, campaign } = await createSequence(7);
    const rows = await prisma.campaignLead.findMany({
      where: { campaignId: campaign.id },
      include: { lead: true },
    });
    const lead = (index: number) =>
      rows.find((row) => row.lead.email === `lead${index}@corp${index}.example`)!;
    await prisma.suppression.create({
      data: { userId: user.id, email: lead(0).lead.email, reason: 'UNSUBSCRIBE' },
    });
    await prisma.blockedDomain.create({ data: { userId: user.id, domain: 'corp1.example' } });
    await prisma.lead.update({
      where: { id: lead(2).leadId },
      data: { emailCheck: 'INVALID', emailCheckNote: 'no mailbox' },
    });
    await prisma.campaign.create({
      data: {
        userId: user.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'other',
        name: 'Other running',
        kind: 'SEQUENCE',
        status: 'ACTIVE',
        leads: { create: { leadId: lead(3).leadId, status: 'ACTIVE' } },
      },
    });
    await prisma.lead.update({ where: { id: lead(4).leadId }, data: { company: '' } });

    const call = await signedIn(origin, user.id);
    const check = await call('POST', `/campaigns/${campaign.id}/preflight`);
    expect(check.status).toBe(200);
    expect(check.body).toMatchObject({
      problems: [],
      waiting: 7,
      eligible: 2,
      skippedTotal: 5,
      skippedByReason: {
        suppressed: 1,
        blocked_domain: 1,
        invalid: 1,
        duplicate: 1,
        missing_variable: 1,
      },
    });
    expect(check.body.firstSendAt).not.toBeNull();
    expect(new Date(check.body.estimatedFinishAt).getTime()).toBeGreaterThan(
      new Date(check.body.lastFirstSendAt).getTime(),
    );
    const missing = check.body.skipped.find(
      (row: { reason: string }) => row.reason === 'missing_variable',
    );
    expect(missing.message).toContain('{{company}}');
    // Preflight changes nothing.
    expect(await prisma.email.count({ where: { campaignId: campaign.id } })).toBe(0);
    expect(
      await prisma.campaignLead.count({ where: { campaignId: campaign.id, status: 'PENDING' } }),
    ).toBe(7);

    expect((await call('POST', `/campaigns/${campaign.id}/launch`)).status).toBe(200);
    const emails = await prisma.email.findMany({ where: { campaignId: campaign.id } });
    expect(emails.map((row) => row.recipient).sort()).toEqual([
      'lead5@corp5.example',
      'lead6@corp6.example',
    ]);
    const after = await prisma.campaignLead.findMany({ where: { campaignId: campaign.id } });
    for (const skipped of check.body.skipped as Array<{
      campaignLeadId: string;
      message: string;
    }>) {
      const row = after.find((item) => item.id === skipped.campaignLeadId)!;
      expect(row.stopReason).toBe(skipped.message);
      expect(row.status).toBe(skipped.campaignLeadId === lead(0).id ? 'UNSUBSCRIBED' : 'STOPPED');
    }

    // Launch refuses on the same problems preflight lists.
    await prisma.campaignSender.deleteMany({ where: { campaignId: campaign.id } });
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'DRAFT' } });
    const broken = await call('POST', `/campaigns/${campaign.id}/preflight`);
    expect(broken.body.problems).toContain('Choose at least one email account.');
    const refused = await call('POST', `/campaigns/${campaign.id}/launch`);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toContain('Choose at least one email account.');
  });
});

describe('queue monitor', () => {
  it('counts the queue per mailbox from PostgreSQL', async () => {
    const { user, sender, campaign } = await createSequence(2);
    const call = await signedIn(origin, user.id);
    expect((await call('POST', `/campaigns/${campaign.id}/launch`)).status).toBe(200);
    const queue = await call('GET', '/queue');
    expect(queue.status).toBe(200);
    const row = queue.body.mailboxes.find((item: { id: string }) => item.id === sender.id);
    expect(row.scheduled + row.waiting).toBe(2);
    expect(row.sending).toBe(0);
    expect(queue.body.totals.scheduled + queue.body.totals.waiting).toBe(2);
    if (row.waiting) expect(row.oldestWaiting.recipient).toMatch(/@corp\d\.example$/);
  });
});
