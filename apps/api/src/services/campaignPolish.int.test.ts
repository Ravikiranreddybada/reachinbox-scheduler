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

/** Every message handed to the mail server, so the test can read its headers. */
const outbox: Array<Record<string, unknown>> = [];
vi.mock('./transports.js', async (original) => {
  const real = await original<typeof import('./transports.js')>();
  return {
    ...real,
    transportFor: async (sender: Parameters<typeof real.transportFor>[0]) => {
      const transport = await real.transportFor(sender);
      return {
        sendMail: async (message: Record<string, unknown>) => {
          outbox.push(message);
          return transport.sendMail(message as never);
        },
      };
    },
  };
});

let server: Server;
let origin: string;

async function deliver(emailId: string): Promise<void> {
  await redis.flushdb();
  const job = {
    data: { emailId } as DeliveryJobData,
    attemptsMade: 0,
    opts: { attempts: 5 },
    updateData: async (data: DeliveryJobData) => void (job.data = data),
    moveToDelayed: async () => undefined,
  };
  await processDelivery(job as unknown as Job<DeliveryJobData, void, 'deliver'>).catch((error) => {
    if (error?.name === 'DelayedError' || error?.name === 'UnrecoverableError') return;
    throw error;
  });
}

const step = (campaignId: string, position: number) =>
  prisma.email.findFirstOrThrow({ where: { campaignId, stepPosition: position } });

beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  outbox.length = 0;
  await redis.flushdb();
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('signatures, quotes, copies and reply-to', () => {
  it('adds the signature with variables, quotes the last email, and sets CC, BCC and reply-to', async () => {
    const { user, sender, campaign } = await createSequence(1, { waitDays: 0 });
    const signature = await prisma.signature.create({
      data: {
        userId: user.id,
        name: 'Main',
        body: '<p>{{sender_name}} | {{sender_first_name}} | {{sender_email}} | {{company}}</p>',
      },
    });
    await prisma.sender.update({
      where: { id: sender.id },
      data: { displayName: 'Ana Diaz', replyTo: 'team@corp.example' },
    });
    await prisma.sequenceStep.update({
      where: { campaignId_position: { campaignId: campaign.id, position: 0 } },
      data: { cc: ['boss@corp.example', 'mate@corp.example'], bcc: ['log@corp.example'] },
    });
    const call = await signedIn(origin, user.id);
    const saved = await call('PATCH', `/campaigns/${campaign.id}`, {
      options: { signatureId: signature.id, quotePrevious: true, cc: ['boss@corp.example'] },
    });
    expect(saved.status).toBe(200);
    expect((await call('POST', `/campaigns/${campaign.id}/launch`)).status).toBe(200);

    const first = await step(campaign.id, 0);
    expect(first.body).toContain('<p>One Acme</p>');
    expect(first.body).toContain(`Ana Diaz | Ana | ${sender.email} | Acme`);

    await deliver(first.id);
    expect(outbox[0]).toMatchObject({
      cc: ['boss@corp.example', 'mate@corp.example'],
      bcc: ['log@corp.example'],
      replyTo: 'team@corp.example',
    });

    // The follow-up replies in the thread and quotes what the lead got.
    const second = await step(campaign.id, 1);
    expect(second.inReplyTo).toBeTruthy();
    expect(second.body).toContain('<p>Two</p>');
    expect(second.body).toContain(`Ana Diaz &lt;${sender.email}&gt; wrote:`);
    expect(second.body).toMatch(/<blockquote[^>]*><p>One Acme<\/p>/);

    // Turning quoting off applies to the email that already waits.
    expect((await call('POST', `/campaigns/${campaign.id}/pause`)).status).toBe(200);
    await call('PATCH', `/campaigns/${campaign.id}`, {
      options: { signatureId: signature.id, quotePrevious: false, cc: ['boss@corp.example'] },
    });
    const edited = await step(campaign.id, 1);
    expect(edited.body).not.toContain('wrote:');
    expect(edited.body).toContain('Ana Diaz | Ana');
    expect((await call('POST', `/campaigns/${campaign.id}/resume`)).status).toBe(200);

    await deliver(edited.id);
    // Step 2 has no copies of its own, so only the campaign's CC is left.
    expect(outbox[1]).toMatchObject({ cc: ['boss@corp.example'], replyTo: 'team@corp.example' });
    expect(outbox[1]!.bcc).toBeUndefined();
  });

  it('refuses a signature of another workspace', async () => {
    const { user, campaign } = await createSequence(1);
    const other = await createSequence(1);
    const foreign = await prisma.signature.create({
      data: { userId: other.user.id, name: 'Theirs', body: '<p>x</p>' },
    });
    const call = await signedIn(origin, user.id);
    const result = await call('PATCH', `/campaigns/${campaign.id}`, {
      options: { signatureId: foreign.id },
    });
    expect(result.status).toBe(422);
  });

  it('saves step copies through the steps route and a reply-to on the mailbox', async () => {
    const { user, sender, campaign } = await createSequence(1);
    const call = await signedIn(origin, user.id);
    const put = await call('PUT', `/campaigns/${campaign.id}/steps`, {
      steps: [{ cc: ['A@corp.example'], bcc: [], variants: [{ subject: 'Hi', body: '<p>x</p>' }] }],
    });
    expect(put.status).toBe(200);
    const detail = await call('GET', `/campaigns/${campaign.id}`);
    expect(detail.body.steps[0]).toMatchObject({ cc: ['a@corp.example'], bcc: [] });

    expect(
      (await call('PATCH', `/senders/${sender.id}`, { replyTo: 'Replies@Corp.example' })).status,
    ).toBe(200);
    expect((await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } })).replyTo).toBe(
      'replies@corp.example',
    );
    // The mailbox's own address is the same as none.
    await call('PATCH', `/senders/${sender.id}`, { replyTo: sender.email });
    expect(
      (await prisma.sender.findUniqueOrThrow({ where: { id: sender.id } })).replyTo,
    ).toBeNull();
  });
});

describe('bulk actions', () => {
  it('changes each campaign on its own and reports the ones it refused', async () => {
    const running = await createSequence(1);
    const draft = await prisma.campaign.create({
      data: {
        userId: running.user.id,
        idempotencyKey: randomUUID(),
        payloadHash: 'sequence',
        name: 'Draft',
        kind: 'SEQUENCE',
        status: 'DRAFT',
      },
    });
    const call = await signedIn(origin, running.user.id);
    expect((await call('POST', `/campaigns/${running.campaign.id}/launch`)).status).toBe(200);

    const ids = [running.campaign.id, draft.id];
    const pause = await call('POST', '/campaigns/bulk', { action: 'pause', ids });
    expect(pause.body).toMatchObject({ done: 1, failed: 1 });
    expect(pause.body.results).toContainEqual({
      id: draft.id,
      ok: false,
      error: 'Only a running campaign can pause.',
    });
    const archive = await call('POST', '/campaigns/bulk', { action: 'archive', ids });
    expect(archive.body).toMatchObject({ done: 2, failed: 0 });
    const resume = await call('POST', '/campaigns/bulk', { action: 'resume', ids });
    expect(resume.body).toMatchObject({ done: 1, failed: 1 });
    expect(
      (await prisma.campaign.findUniqueOrThrow({ where: { id: running.campaign.id } })).status,
    ).toBe('ACTIVE');

    // A running campaign is refused; the draft is deleted.
    const remove = await call('POST', '/campaigns/bulk', { action: 'delete', ids });
    expect(remove.body).toMatchObject({ done: 1, failed: 1 });
    expect(await prisma.campaign.count({ where: { id: draft.id } })).toBe(0);

    // Another workspace's campaign is not found, and nothing about it changes.
    const stranger = await createSequence(1);
    const foreign = await call('POST', '/campaigns/bulk', {
      action: 'archive',
      ids: [stranger.campaign.id],
    });
    expect(foreign.body.results[0]).toMatchObject({ ok: false, error: 'Campaign not found' });
  });
});

describe('moving leads and campaigns', () => {
  it('moves leads to another campaign, where they start at step 1', async () => {
    const source = await createSequence(2);
    const call = await signedIn(origin, source.user.id);
    const target = await call('POST', `/campaigns/${source.campaign.id}/duplicate`);
    expect(target.status).toBe(201);
    expect((await call('POST', `/campaigns/${source.campaign.id}/launch`)).status).toBe(200);

    const rows = await prisma.campaignLead.findMany({
      where: { campaignId: source.campaign.id },
      include: { lead: true },
      orderBy: { createdAt: 'asc' },
    });
    const moving = rows.find((row) => row.lead.email === 'lead0@corp0.example')!;
    const waiting = await prisma.email.findFirstOrThrow({
      where: { campaignLeadId: moving.id, status: 'SCHEDULED' },
    });

    const moved = await call('POST', `/campaigns/${source.campaign.id}/leads/move`, {
      ids: [moving.id],
      campaignId: target.body.id,
    });
    expect(moved.body).toEqual({ moved: 1, alreadyThere: 0, notMovable: 0 });
    // Nothing was sent to it in the old campaign, so it leaves it, and its email is cancelled.
    expect(await prisma.campaignLead.count({ where: { id: moving.id } })).toBe(0);
    expect(await prisma.email.count({ where: { id: waiting.id } })).toBe(0);
    const there = await prisma.campaignLead.findFirstOrThrow({
      where: { campaignId: target.body.id, leadId: moving.leadId },
    });
    expect(there.status).toBe('PENDING');

    // Launching the new campaign gives it its first email there.
    expect((await call('POST', `/campaigns/${target.body.id}/launch`)).status).toBe(200);
    expect(await prisma.email.count({ where: { campaignLeadId: there.id, stepPosition: 0 } })).toBe(
      1,
    );

    // A lead that is there already is not added twice.
    const other = rows.find((row) => row.id !== moving.id)!;
    await prisma.campaignLead.create({
      data: { campaignId: target.body.id, leadId: other.leadId },
    });
    const again = await call('POST', `/campaigns/${source.campaign.id}/leads/move`, {
      ids: [other.id],
      campaignId: target.body.id,
    });
    expect(again.body).toEqual({ moved: 0, alreadyThere: 1, notMovable: 0 });
  });

  it('moves a draft to another workspace of the same person, and refuses a launched one', async () => {
    const { user, campaign } = await createSequence(2);
    const workspace = await prisma.user.create({
      data: { name: 'Second', ownerId: user.id, email: `workspace-${randomUUID()}@supmail.local` },
    });
    // The second workspace already has one of the leads, with its own values.
    await prisma.lead.create({
      data: { userId: workspace.id, email: 'lead0@corp0.example', firstName: 'Kept' },
    });
    const call = await signedIn(origin, user.id);
    const moved = await call('POST', `/campaigns/${campaign.id}/move`, {
      workspaceId: workspace.id,
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ workspaceId: workspace.id, leads: 2 });
    const row = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaign.id },
      include: { senders: true, leads: { include: { lead: true } } },
    });
    expect(row.userId).toBe(workspace.id);
    expect(row.senders).toHaveLength(0);
    expect(row.leads.every((item) => item.lead.userId === workspace.id)).toBe(true);
    expect(
      row.leads.find((item) => item.lead.email === 'lead0@corp0.example')!.lead.firstName,
    ).toBe('Kept');
    const audit = await prisma.auditLog.findFirst({
      where: { workspaceId: workspace.id, action: 'campaign.moved_in' },
    });
    expect(audit?.targetId).toBe(campaign.id);

    const launched = await createSequence(1);
    const owner = await signedIn(origin, launched.user.id);
    expect((await owner('POST', `/campaigns/${launched.campaign.id}/launch`)).status).toBe(200);
    const mine = await prisma.user.create({
      data: {
        name: 'Third',
        ownerId: launched.user.id,
        email: `workspace-${randomUUID()}@supmail.local`,
      },
    });
    const refused = await owner('POST', `/campaigns/${launched.campaign.id}/move`, {
      workspaceId: mine.id,
    });
    expect(refused.status).toBe(409);
    // A workspace this person has no access to is not found.
    const draft = await createSequence(1);
    const stranger = await signedIn(origin, draft.user.id);
    expect(
      (await stranger('POST', `/campaigns/${draft.campaign.id}/move`, { workspaceId: mine.id }))
        .status,
    ).toBe(404);
  });
});
