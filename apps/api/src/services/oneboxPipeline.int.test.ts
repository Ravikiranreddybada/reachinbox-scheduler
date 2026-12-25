import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from './activity.js';
import { parseMessage } from './imapSync.js';
import { ingestMessage } from './inbox.js';
import { anyWordQuery } from './knowledge.js';
import { storeReplyDraft, writeReply } from './replyDraft.js';
import { activateCampaign } from './sequence.js';

/** No test calls the real AI service. */
const ai = vi.hoisted(() => ({ askClaude: vi.fn() }));
vi.mock('./ai.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./ai.js')>();
  return { ...real, askClaude: ai.askClaude, aiEnabledFor: async () => true };
});

let server: Server;
let origin: string;
beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
  ai.askClaude.mockReset();
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

const answer = (over: object = {}) => ({
  needsFacts: false,
  covered: true,
  missing: '',
  paragraphs: ['Thanks for asking.'],
  uses: [],
  ...over,
});

/** A launched one-lead campaign whose lead answered with `text`. */
async function replied(text: string, options: object = {}) {
  const { user, sender, campaign } = await createSequence(1, { options });
  await activateCampaign(campaign.id);
  const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
  await prisma.email.update({
    where: { id: email.id },
    data: { status: 'SENT', sentAt: new Date(Date.now() - 60_000) },
  });
  const message = await parseMessage(
    Buffer.from(
      [
        `From: Dana Lead <${email.recipient}>`,
        `To: ${sender.email}`,
        `Message-ID: <${email.id}@mail.example>`,
        `In-Reply-To: <${email.id}@reachinbox.local>`,
        'Subject: Re: Hi',
        `Date: ${new Date().toUTCString()}`,
        '',
        text,
      ].join('\r\n'),
    ),
  );
  await ingestMessage(sender, message);
  const thread = await prisma.thread.findFirstOrThrow({ where: { userId: user.id } });
  return { user, sender, campaign, email, thread, call: await signedIn(origin, user.id) };
}

describe('knowledge base', () => {
  it('builds an OR query of real words only', () => {
    expect(anyWordQuery('What is the PRICE?! Do you offer refunds; DROP TABLE')).toBe(
      'price | offer | refunds | drop | table',
    );
    expect(anyWordQuery('hi, is it ok?')).toBe('');
  });

  it('finds entries by any word, best match first, inside the workspace only', async () => {
    const { user } = await createTenant('kb');
    const other = await createTenant('kb-other');
    const call = await signedIn(origin, user.id);
    await call('POST', '/knowledge', {
      kind: 'FAQ',
      title: 'How much does it cost?',
      body: 'Plans start at 49 euros per month, billed yearly.',
    });
    await call('POST', '/knowledge', { title: 'Security', body: 'Data is stored in the EU.' });
    await prisma.knowledgeEntry.create({
      data: { userId: other.user.id, title: 'Cost', body: 'Other workspace costs' },
    });
    const found = await call('GET', '/knowledge?q=what does it cost per month');
    expect(found.body.items.map((item: { title: string }) => item.title)).toEqual([
      'How much does it cost?',
    ]);
    expect((await call('GET', '/knowledge')).body.items).toHaveLength(2);
  });
});

describe('AI replies with sources', () => {
  it('gives Claude the matching facts and keeps only real quotes', async () => {
    const { user, thread } = await replied('What does it cost per month?');
    const fact = await prisma.knowledgeEntry.create({
      data: { userId: user.id, title: 'Pricing', body: 'Plans start at 49 euros per month.' },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { settings: { calendarUrl: 'https://cal.example/dana' } },
    });
    ai.askClaude.mockResolvedValue(
      answer({
        needsFacts: true,
        paragraphs: ['Plans start at 49 euros per month.', 'Book here: https://cal.example/dana'],
        uses: [
          { factId: fact.id, quote: 'Plans start at 49 euros per month.' },
          { factId: 'made-up', quote: 'Free forever' },
        ],
      }),
    );
    const written = await writeReply(user.id, thread.id);
    const request = ai.askClaude.mock.calls[0]![1];
    expect(request.task).toContain(fact.id);
    expect(request.task).toContain('https://cal.example/dana');
    expect(written.handoff).toBeNull();
    expect(written.sources).toEqual([
      { id: fact.id, title: 'Pricing', quote: 'Plans start at 49 euros per month.' },
    ]);
    expect(written.body).toContain('<a href="https://cal.example/dana">');
  });

  it('passes the conversation to a person when no fact covers the question', async () => {
    const { user, thread } = await replied('Do you support SAML login?');
    ai.askClaude.mockResolvedValue(
      answer({ needsFacts: true, covered: false, missing: 'SAML login', paragraphs: ['Yes!'] }),
    );
    await storeReplyDraft(user.id, thread.id);
    const draft = await prisma.replyDraft.findFirstOrThrow({ where: { threadId: thread.id } });
    expect(draft).toMatchObject({ status: 'HANDOFF', body: '', handoffReason: 'SAML login' });
    const note = await prisma.notification.findFirstOrThrow({
      where: { userId: user.id, type: 'reply.handoff' },
    });
    expect(note.title).toContain('needs a person');
  });
});

describe('approval queue', () => {
  it('sends an approved answer once, with the edits, and never on its own', async () => {
    ai.askClaude.mockResolvedValue(answer());
    const { user, thread, call } = await replied('Sounds good, tell me more', {
      aiReplyDrafts: true,
    });
    await vi.waitFor(async () =>
      expect(await prisma.replyDraft.count({ where: { threadId: thread.id } })).toBe(1),
    );
    const replies = () =>
      prisma.email.count({ where: { userId: user.id, campaign: { kind: 'REPLY' } } });
    expect(await replies()).toBe(0);

    const queue = await call('GET', '/reply-drafts');
    expect(queue.body.total).toBe(1);
    expect((await call('GET', '/threads?folder=approvals')).body.total).toBe(1);
    const id = queue.body.items[0].id;
    const [first, second] = await Promise.all([
      call('POST', `/reply-drafts/${id}/approve`, { body: '<p>Edited by me</p>' }),
      call('POST', `/reply-drafts/${id}/approve`, { body: '<p>Edited by me</p>' }),
    ]);
    expect([first.status, second.status].sort()).toEqual([202, 409]);
    expect(await replies()).toBe(1);
    const sent = await prisma.email.findFirstOrThrow({
      where: { userId: user.id, campaign: { kind: 'REPLY' } },
    });
    expect(sent.body).toBe('<p>Edited by me</p>');
    const stored = await prisma.replyDraft.findUniqueOrThrow({ where: { id } });
    expect(stored).toMatchObject({ status: 'APPROVED', emailId: sent.id, decidedById: user.id });
    expect((await call('GET', '/reply-drafts')).body.total).toBe(0);
  });

  it('rejects, and a reply written by hand replaces a waiting answer', async () => {
    ai.askClaude.mockResolvedValue(answer());
    const { user, thread, call } = await replied('Can you share more?');
    await storeReplyDraft(user.id, thread.id);
    const draft = await prisma.replyDraft.findFirstOrThrow({ where: { threadId: thread.id } });
    expect((await call('POST', `/reply-drafts/${draft.id}/reject`)).status).toBe(204);
    expect((await call('POST', `/reply-drafts/${draft.id}/approve`)).status).toBe(409);

    await storeReplyDraft(user.id, thread.id);
    const reply = await call('POST', `/threads/${thread.id}/reply`, {
      body: '<p>My own words</p>',
      idempotencyKey: 'by-hand-0001',
    });
    expect(reply.status).toBe(202);
    const statuses = await prisma.replyDraft.findMany({
      where: { threadId: thread.id },
      orderBy: { createdAt: 'asc' },
      select: { status: true },
    });
    expect(statuses.map((row) => row.status)).toEqual(['REJECTED', 'SUPERSEDED']);
  });
});

describe('tags and pipeline', () => {
  it('opens a deal from a tag, moves it forward only, and keeps won deals closed', async () => {
    const { thread, call } = await replied('Maybe later');
    const stageOf = async () =>
      (await prisma.deal.findUniqueOrThrow({ where: { threadId: thread.id } })).stage;
    await call('PATCH', `/threads/${thread.id}`, { tag: 'Interested' });
    const deal = await prisma.deal.findUniqueOrThrow({ where: { threadId: thread.id } });
    expect(deal).toMatchObject({ stage: 'Interested', status: 'OPEN', value: 100 });
    expect(deal.leadId).toBe(thread.leadId);
    expect(deal.leadId).not.toBeNull();

    await call('PATCH', `/threads/${thread.id}`, { tag: 'Meeting Booked' });
    expect(await stageOf()).toBe('Meeting booked');
    await call('PATCH', `/threads/${thread.id}`, { tag: 'Interested' });
    expect(await stageOf()).toBe('Meeting booked');

    expect((await call('PATCH', `/deals/${deal.id}`, { status: 'WON' })).status).toBe(200);
    await call('PATCH', `/threads/${thread.id}`, { tag: 'Meeting Completed' });
    const won = await prisma.deal.findUniqueOrThrow({ where: { id: deal.id } });
    expect(won).toMatchObject({ status: 'WON', stage: 'Meeting booked' });
    expect(won.closedAt).not.toBeNull();

    const board = await call('GET', '/deals');
    expect(board.body.stages).toEqual(['Interested', 'Meeting booked', 'Meeting held', 'Proposal']);
    expect(board.body.totals).toEqual([
      { status: 'WON', stage: 'Meeting booked', count: 1, value: 100 },
    ]);
  });

  it('checks a deal owner and stage, and lets a viewer only read', async () => {
    const owner = await createTenant('deal-owner');
    const viewer = await createTenant('deal-viewer');
    const stranger = await createTenant('deal-stranger');
    const call = await signedIn(origin, owner.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Sales' })).body;
    await call('POST', `/workspaces/${space.id}/members`, {
      email: viewer.user.email,
      role: 'VIEWER',
    });
    const inSpace = await signedIn(origin, owner.user.id, `; workspace=${space.id}`);
    expect(
      (await inSpace('POST', '/deals', { name: 'Acme', ownerId: stranger.user.id })).status,
    ).toBe(400);
    expect((await inSpace('POST', '/deals', { name: 'Acme', stage: 'Nope' })).status).toBe(400);
    const made = await inSpace('POST', '/deals', { name: 'Acme', ownerId: viewer.user.id });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ stage: 'Interested', ownerId: viewer.user.id });
    const owners = (await inSpace('GET', '/deals/owners')).body.items.map(
      (item: { id: string }) => item.id,
    );
    expect(owners.sort()).toEqual([owner.user.id, viewer.user.id].sort());

    const asViewer = await signedIn(origin, viewer.user.id, `; workspace=${space.id}`);
    expect((await asViewer('GET', '/deals')).body.items).toHaveLength(1);
    expect((await asViewer('PATCH', `/deals/${made.body.id}`, { value: 5 })).status).toBe(403);
  });

  it('counts a custom positive tag as an opportunity, and renames a tag everywhere', async () => {
    const { thread, call } = await replied('Ok');
    await call('PATCH', '/account', {
      settings: {
        tags: ['Hot', 'Cold'],
        positiveTags: ['Hot'],
        tagColors: { Hot: 'red' },
        tagStages: { Hot: 'Proposal' },
      },
    });
    await call('PATCH', `/threads/${thread.id}`, { tag: 'hot' });
    const lead = await prisma.campaignLead.findUniqueOrThrow({
      where: { id: thread.campaignLeadId! },
    });
    expect(lead.opportunity).toBe(true);
    expect((await prisma.deal.findUniqueOrThrow({ where: { threadId: thread.id } })).stage).toBe(
      'Proposal',
    );

    await call('PATCH', `/threads/${thread.id}`, { tag: 'Hot' });
    const renamed = await call('POST', '/threads/tags/rename', { from: 'Hot', to: 'Burning' });
    expect(renamed.body.renamed).toBe(1);
    expect((await prisma.thread.findUniqueOrThrow({ where: { id: thread.id } })).tag).toBe(
      'Burning',
    );
    const settings = (await call('GET', '/account')).body.settings;
    expect(settings).toMatchObject({
      tags: ['Burning', 'Cold'],
      positiveTags: ['Burning'],
      tagColors: { Burning: 'red' },
      tagStages: { Burning: 'Proposal' },
    });
    const clash = await call('POST', '/threads/tags/rename', { from: 'Cold', to: 'burning' });
    expect(clash.status).toBe(409);
  });
});

describe('link a conversation to a lead', () => {
  it('links to an existing lead or makes one, but never to another workspace', async () => {
    const { user, sender } = await createTenant('link');
    const other = await createTenant('link-other');
    const foreign = await prisma.lead.create({
      data: { userId: other.user.id, email: 'x@other.example' },
    });
    const thread = await prisma.thread.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        contactEmail: 'sam@new.example',
        contactName: 'Sam Rivera Diaz',
        lastDirection: 'INBOUND',
        lastMessageAt: new Date(),
        primary: false,
      },
    });
    const call = await signedIn(origin, user.id);
    const refused = await call('POST', `/threads/${thread.id}/lead`, { leadId: foreign.id });
    expect(refused.status).toBe(404);
    const made = await call('POST', `/threads/${thread.id}/lead`, { create: true });
    expect(made.status).toBe(200);
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: made.body.leadId } });
    expect(lead).toMatchObject({
      userId: user.id,
      email: 'sam@new.example',
      firstName: 'Sam',
      lastName: 'Rivera Diaz',
    });
    const detail = await call('GET', `/threads/${thread.id}`);
    expect(detail.body.lead.id).toBe(lead.id);
    expect((await call('DELETE', `/threads/${thread.id}/lead`)).status).toBe(204);
    expect((await prisma.thread.findUniqueOrThrow({ where: { id: thread.id } })).leadId).toBeNull();
  });

  it('links a new conversation to its campaign lead on import', async () => {
    const { thread } = await replied('Hello');
    const campaignLead = await prisma.campaignLead.findUniqueOrThrow({
      where: { id: thread.campaignLeadId! },
    });
    expect(thread.leadId).toBe(campaignLead.leadId);
  });
});
