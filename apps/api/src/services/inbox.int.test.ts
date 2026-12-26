import type { Email, Sender } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence } from '../../test/fixtures.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from './activity.js';
import { parseMessage } from './imapSync.js';
import { ingestMessage, sendReply } from './inbox.js';
import { importLeads } from './leads.js';
import { activateCampaign } from './sequence.js';

const raw = (headers: string[], body: string) =>
  parseMessage(Buffer.from([...headers, '', body].join('\r\n')));

/** A campaign with step one sent and step two waiting. */
async function contacted() {
  const seed = await createSequence(1);
  await activateCampaign(seed.campaign.id);
  const first = await prisma.email.findFirstOrThrow({ where: { campaignId: seed.campaign.id } });
  const sent = await prisma.email.update({
    where: { id: first.id },
    data: { status: 'SENT', sentAt: new Date(Date.now() - 60_000) },
  });
  await prisma.email.create({
    data: {
      userId: seed.user.id,
      senderId: seed.sender.id,
      campaignId: seed.campaign.id,
      campaignLeadId: first.campaignLeadId,
      stepPosition: 1,
      recipient: first.recipient,
      subject: 'Re: Hi',
      body: 'Two',
      scheduledAt: new Date(Date.now() + 86_400_000),
      idempotencyKey: `next-${first.id}`,
    },
  });
  return { ...seed, sent };
}
const reply = (email: Email, text: string, extra: string[] = [], threaded = true) =>
  raw(
    [
      `From: Lead Zero <${email.recipient}>`,
      'To: me@example.com',
      `Message-ID: <${Math.random()}@mail.example>`,
      ...(threaded ? [`In-Reply-To: <${email.id}@reachinbox.local>`] : []),
      'Subject: Re: Hi Lead0',
      `Date: ${new Date().toUTCString()}`,
      ...extra,
    ],
    text,
  );
const bounce = (email: Email, sender: Sender, action: string, status: string) =>
  raw(
    [
      'From: MAILER-DAEMON@mx.example',
      `To: ${sender.email}`,
      `Message-ID: <${Math.random()}@mx.example>`,
      `Subject: Delivery status`,
      'MIME-Version: 1.0',
      'Content-Type: multipart/report; report-type=delivery-status; boundary="b"',
    ],
    [
      '--b',
      'Content-Type: text/plain',
      '',
      'Host 10.5.5.1 said 550 in the quoted text.',
      '--b',
      'Content-Type: message/delivery-status',
      '',
      'Reporting-MTA: dns; mx.example',
      '',
      `Final-Recipient: rfc822; ${email.recipient}`,
      `Action: ${action}`,
      `Status: ${status}`,
      '',
      '--b',
      'Content-Type: message/rfc822',
      '',
      `Message-ID: <${email.id}@reachinbox.local>`,
      'Subject: Hi',
      '',
      'Hello',
      '--b--',
    ].join('\r\n'),
  );
const leadOf = (campaignId: string) =>
  prisma.campaignLead.findFirstOrThrow({ where: { campaignId } });
const pendingOf = (campaignId: string) =>
  prisma.email.count({ where: { campaignId, status: 'SCHEDULED' } });

beforeEach(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

describe('reply import', () => {
  it('blocks a person who asks to be removed, and cancels what waits', async () => {
    const { sender, user, campaign, sent } = await contacted();
    expect(await ingestMessage(sender, await reply(sent, 'Please remove me from your list'))).toBe(
      'reply',
    );
    expect(
      await prisma.suppression.findUnique({
        where: { userId_email: { userId: user.id, email: sent.recipient } },
      }),
    ).toMatchObject({ reason: 'UNSUBSCRIBE' });
    expect((await leadOf(campaign.id)).status).toBe('UNSUBSCRIBED');
    expect(await pendingOf(campaign.id)).toBe(0);
  });

  it('does not block a person who only says no, or who quotes our unsubscribe line', async () => {
    for (const text of [
      'Not interested, thanks',
      'Sounds good!\r\n\r\nOn Mon, 1 Jan 2026, Ann <a@b.co> wrote:\r\n> Hi\r\n> Unsubscribe',
    ]) {
      const { sender, user, sent } = await contacted();
      await ingestMessage(sender, await reply(sent, text));
      expect(await prisma.suppression.count({ where: { userId: user.id } })).toBe(0);
    }
  });

  it('stops the sequence, tags the lead, and imports a message once', async () => {
    const { sender, campaign, sent } = await contacted();
    const message = await reply(sent, 'Sounds good, tell me more');
    const results = await Promise.all([
      ingestMessage(sender, message),
      ingestMessage(sender, message),
    ]);
    expect(results.sort()).toEqual(['duplicate', 'reply']);
    expect(await leadOf(campaign.id)).toMatchObject({ status: 'REPLIED', opportunity: true });
    expect(await pendingOf(campaign.id)).toBe(0);
    const thread = await prisma.thread.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(thread).toMatchObject({ tag: 'Interested', unread: true, primary: true });
  });

  it('keeps the sequence after an out-of-office message', async () => {
    const { sender, campaign, sent } = await contacted();
    const message = await reply(sent, 'I am away', ['Auto-Submitted: auto-replied']);
    expect(await ingestMessage(sender, message)).toBe('automatic');
    expect(await pendingOf(campaign.id)).toBe(1);
  });

  it('does not take mail from before the outreach as a reply', async () => {
    const { sender, campaign, sent } = await contacted();
    const old = await reply(sent, 'Older topic', [], false);
    const before = { ...old, date: new Date(Date.now() - 86_400_000) };
    expect(await ingestMessage(sender, before)).toBe('other');
    expect(await pendingOf(campaign.id)).toBe(1);
    expect(await ingestMessage(sender, await reply(sent, 'Hello', [], false))).toBe('reply');
  });

  it('accepts a NUL character', async () => {
    const { sender, sent } = await contacted();
    expect(await ingestMessage(sender, await reply(sent, 'bad \0 byte'))).toBe('reply');
  });

  it('suppresses a hard bounce but not a delay notice', async () => {
    const { sender, user, campaign, sent } = await contacted();
    await ingestMessage(sender, await bounce(sent, sender, 'delayed', '4.4.1'));
    expect(await prisma.suppression.count({ where: { userId: user.id } })).toBe(0);
    expect(await pendingOf(campaign.id)).toBe(1);
    await ingestMessage(sender, await bounce(sent, sender, 'failed', '5.1.1'));
    expect(await prisma.suppression.count({ where: { userId: user.id } })).toBe(1);
    expect(await leadOf(campaign.id)).toMatchObject({ status: 'BOUNCED' });
    expect(await pendingOf(campaign.id)).toBe(0);
  });

  it('answers in the same thread, once per key', async () => {
    const { sender, user, sent } = await contacted();
    const message = await reply(sent, 'Who is this?');
    await ingestMessage(sender, message);
    const thread = await prisma.thread.findFirstOrThrow({ where: { userId: user.id } });
    const input = { body: '<p>Hi, it is me</p>', idempotencyKey: 'reply-key-1' };
    const [a, b] = await Promise.all([
      sendReply(user.id, thread.id, input),
      sendReply(user.id, thread.id, input),
    ]);
    expect(a.emailId).toBe(b.emailId);
    expect(await prisma.email.findUniqueOrThrow({ where: { id: a.emailId } })).toMatchObject({
      inReplyTo: message.messageId,
      threadId: thread.id,
      subject: 'Re: Hi Lead0',
    });
  });
});

describe('lead import', () => {
  it('counts bad rows, merges custom columns, and keeps values for blank cells', async () => {
    const { user } = await createSequence(0);
    const first = await importLeads(user.id, [
      { email: 'Ann@Example.com', firstName: "Ann O'Neil", company: 'Acme', custom: { a: '1' } },
      { email: 'not-an-email' },
      { email: 'ann@example.com', firstName: 'Ann', company: 'Acme', custom: { a: '1' } },
    ]);
    expect(first).toMatchObject({ created: 1, updated: 0, skipped: 1, merged: 1 });
    const second = await importLeads(user.id, [
      { email: 'ann@example.com', company: '', title: 'CEO', custom: { b: '2' } },
    ]);
    expect(second).toMatchObject({ created: 0, updated: 1, leadIds: first.leadIds });
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: first.leadIds[0] } })).toMatchObject({
      firstName: 'Ann',
      company: 'Acme',
      title: 'CEO',
      custom: { a: '1', b: '2' },
    });
  });

  it('keeps every filled cell when two rows are the same person', async () => {
    const { user } = await createSequence(0);
    const result = await importLeads(user.id, [
      { email: 'bo@example.com', firstName: 'Bo', company: 'Acme', custom: { city: 'Pune' } },
      { email: 'BO@example.com', firstName: 'Bob', company: '', custom: { city: '' } },
    ]);
    expect(result).toMatchObject({ created: 1, merged: 1, skipped: 0 });
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: result.leadIds[0] } })).toMatchObject(
      { firstName: 'Bob', company: 'Acme', custom: { city: 'Pune' } },
    );
  });
});
