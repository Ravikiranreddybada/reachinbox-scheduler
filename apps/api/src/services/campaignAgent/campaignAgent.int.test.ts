import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTenant } from '../../../test/fixtures.js';
import { signedIn, startApp } from '../../../test/http.js';
import { HttpError } from '../../http/errors.js';
import { prisma, redis } from '../../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../../queues/emailQueue.js';
import { taskQueue } from '../../queues/taskQueue.js';
import { recoverTasks, runTask } from '../../workers/taskWorker.js';
import { webhookQueue } from '../activity.js';
import { aiValueGaveUp } from '../aiColumns.js';
import { agentGaveUp } from './run.js';

const ai = vi.hoisted(() => ({ askAi: vi.fn(), enabled: { value: true } }));
vi.mock('../ai.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ai.js')>();
  return { ...real, askAi: ai.askAi, aiEnabledFor: async () => ai.enabled.value };
});
const site = vi.hoisted(() => ({ pages: {} as Record<string, string> }));
vi.mock('../../lib/safeHttp.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/safeHttp.js')>();
  return {
    ...real,
    fetchPage: async (url: string) => {
      const text = site.pages[url];
      if (!text) throw new Error('no such page');
      return { url, status: 200, contentType: 'text/html', text };
    },
  };
});

let server: Server;
let origin: string;
beforeAll(() => {
  ({ server, origin } = startApp());
});
afterAll(async () => {
  server.close();
  await Promise.all([
    emailQueue.close(),
    searchSyncQueue.close(),
    webhookQueue.close(),
    taskQueue.close(),
  ]);
  await prisma.$disconnect();
  await redis.quit();
});

const GOOD = {
  emails: [
    {
      subject: 'Invoices at {{company|your company}}',
      paragraphs: ['Hi {{firstName|there}},', 'Do you still send invoices by hand?'],
      waitDays: 0,
    },
    { subject: 'ignored', paragraphs: ['A short demo takes ten minutes. Shall I?'], waitDays: 4 },
  ],
};
/** What each agent answers. A test changes only the one it is about. */
type Request = { system: string; task: string; data?: string };
const answers = {
  facts: () => ({ facts: [{ title: 'Price', text: 'It costs 10 dollars a month.' }] }),
  plan: () => ({ name: 'Invoice time', audience: 'Finance leads', angle: 'Save an hour a day.' }),
  leads: (): unknown => ({ leaveOut: [{ number: 1, reason: 'A student' }] }),
  write: (_request: Request): unknown => GOOD,
  review: (): unknown => ({ problems: [] }),
};
let now = { ...answers };
const respond = async (_userId: string, request: Request) => {
  if (request.system.includes('collect facts')) return now.facts();
  if (request.system.includes('plan honest')) return now.plan();
  if (request.system.includes('check a lead list')) return now.leads();
  if (request.system.includes('strict but fair editor')) return now.review();
  if (request.system.includes('cold email sequences')) return now.write(request);
  throw new Error(`Unexpected request: ${request.system}`);
};
beforeEach(async () => {
  await redis.flushdb();
  ai.askAi.mockReset().mockImplementation(respond);
  ai.enabled.value = true;
  now = { ...answers };
  site.pages = {};
});

const GOAL = { goal: 'Book demos of our invoice tool with finance leads', emails: 2 };
async function start(brief: object = {}) {
  const { user, sender } = await createTenant('agent');
  await prisma.lead.create({
    data: {
      userId: user.id,
      email: 'old@example.com',
      title: 'CFO',
      createdAt: new Date(Date.now() - 60_000),
    },
  });
  await prisma.lead.create({
    data: { userId: user.id, email: 'new@example.com', title: 'Student' },
  });
  const call = await signedIn(origin, user.id);
  const made = await call('POST', '/ai-runs', { ...GOAL, ...brief });
  return { user, sender, call, made, id: made.body?.id as string };
}
const work = (runId: string) => runTask({ kind: 'agentRun', runId });
const row = (id: string) => prisma.agentRun.findUniqueOrThrow({ where: { id } });

describe('campaign agents', () => {
  it('make a complete draft and send nothing', async () => {
    site.pages = {
      'https://example.com': '<p>Invoices in one click</p><a href="/pricing">Pricing</a>',
      'https://example.com/pricing': '<p>10 dollars a month</p>',
    };
    const { user, sender, call, made, id } = await start({ website: 'example.com' });
    expect(made.status).toBe(202);
    expect(
      await prisma.auditLog.count({
        where: { workspaceId: user.id, action: 'ai.agents_started', targetId: id },
      }),
    ).toBe(1);
    await work(id);

    const run = (await call('GET', `/ai-runs/${id}`)).body;
    expect(run).toMatchObject({ status: 'DONE', error: '', problems: [] });
    expect(run.log.map((item: { agent: string }) => item.agent)).toEqual([
      'research',
      'plan',
      'leads',
      'write',
      'review',
      'personalise',
      'build',
    ]);
    expect(run.newFacts).toHaveLength(1);
    expect(run.leftOut).toEqual([{ email: 'new@example.com', reason: 'A student' }]);

    const campaign = await prisma.campaign.findUniqueOrThrow({
      where: { id: run.campaignId },
      include: {
        steps: { include: { variants: true }, orderBy: { position: 'asc' } },
        leads: { include: { lead: true } },
        senders: true,
      },
    });
    expect(campaign).toMatchObject({ status: 'DRAFT', kind: 'SEQUENCE', name: 'Invoice time' });
    expect(campaign.options).toMatchObject({ aiReplyDrafts: true });
    expect(campaign.leads.map((item) => item.lead.email)).toEqual(['old@example.com']);
    expect(campaign.senders.map((item) => item.senderId)).toEqual([sender.id]);
    expect(campaign.steps.map((step) => step.waitDays)).toEqual([0, 4]);
    expect(campaign.steps[0]!.variants[0]!.body).toContain('{{first_line}}');
    expect(campaign.steps[1]!.variants[0]!.subject).toBe('');
    // First lines wait for a person, and no email exists yet.
    expect(await prisma.leadAiValue.count({ where: { column: { userId: user.id } } })).toBe(1);
    expect(await prisma.email.count({ where: { userId: user.id } })).toBe(0);
    // The person hears about them before launch.
    const check = await call('POST', `/campaigns/${run.campaignId}/preflight`);
    expect(JSON.stringify(check.body.warnings)).toContain('1 lead has a {{first_line}} from AI');
    // Both pages of the site were read.
    expect(ai.askAi.mock.calls[0]![1].data).toContain('10 dollars a month');
  });

  it('sends bad emails back to the writer, then accepts the better ones', async () => {
    let tries = 0;
    now.write = (request) => {
      tries += 1;
      if (tries === 1) {
        return { emails: [{ ...GOOD.emails[0], paragraphs: ['Ask [name].'] }, GOOD.emails[1]] };
      }
      expect(request.task).toContain('placeholder [name]');
      return GOOD;
    };
    const { id } = await start();
    await work(id);
    expect(tries).toBe(2);
    expect(await row(id)).toMatchObject({ status: 'DONE' });
  });

  it('stops asking for changes at the limit and tells the person', async () => {
    now.review = () => ({ problems: ['Email 1: the claim has no fact.'] });
    const { id, call } = await start();
    await work(id);
    const run = (await call('GET', `/ai-runs/${id}`)).body;
    expect(run.status).toBe('DONE');
    expect(run.problems).toEqual(['Email 1: the claim has no fact.']);
    expect(run.log.filter((item: { agent: string }) => item.agent === 'write')).toHaveLength(3);
  });

  it('goes on after a busy Gemini without doing the finished steps again', async () => {
    now.write = () => {
      throw new HttpError(429, 'Google is busy.', 'AI_LIMIT');
    };
    const { id } = await start();
    await expect(work(id)).rejects.toThrow('Google is busy.');
    expect(await row(id)).toMatchObject({
      status: 'RUNNING',
      node: 'write',
      error: 'Google is busy.',
    });
    now.write = answers.write;
    ai.askAi.mockClear();
    await work(id);
    expect(await row(id)).toMatchObject({ status: 'DONE', error: '' });
    // Only the writer and the reviewer ran in the second try.
    expect(ai.askAi).toHaveBeenCalledTimes(2);
  });

  it('does not wait for a daily limit', async () => {
    now.write = () => {
      throw new HttpError(429, 'The daily limit is used up.', 'AI_DAILY_LIMIT');
    };
    const { id } = await start();
    await work(id);
    expect(await row(id)).toMatchObject({ status: 'FAILED', error: 'The daily limit is used up.' });
  });

  it('can be tried again after it gave up', async () => {
    const { id, call } = await start();
    await agentGaveUp(id, new HttpError(429, 'Google is busy.'));
    expect(await row(id)).toMatchObject({ status: 'FAILED', error: 'Google is busy.' });
    expect((await call('POST', `/ai-runs/${id}/retry`)).status).toBe(202);
    await work(id);
    expect(await row(id)).toMatchObject({ status: 'DONE', attempt: 1 });
    expect((await call('POST', `/ai-runs/${id}/retry`)).status).toBe(404);
  });

  it('makes one campaign when two workers have the same run', async () => {
    const { id, user } = await start({ firstLines: false });
    await Promise.all([work(id), work(id)]);
    await work(id);
    expect(await row(id)).toMatchObject({ status: 'DONE' });
    expect(await prisma.campaign.count({ where: { userId: user.id } })).toBe(1);
  });

  it('makes no campaign after a stop in the middle', async () => {
    const { id, user, call } = await start();
    now.review = () => ({ problems: [] });
    now.write = () => GOOD;
    ai.askAi.mockImplementation(async (userId: string, request: Request) => {
      if (request.system.includes('strict but fair editor')) {
        expect((await call('POST', `/ai-runs/${id}/stop`)).status).toBe(200);
      }
      return respond(userId, request);
    });
    await work(id);
    expect(await row(id)).toMatchObject({ status: 'CANCELLED', campaignId: null });
    expect(await prisma.campaign.count({ where: { userId: user.id } })).toBe(0);
  });

  it('works on one campaign at a time and gets its job back after a restart', async () => {
    const { id, call } = await start();
    expect((await call('POST', '/ai-runs', GOAL)).body.code).toBe('AGENT_BUSY');
    await redis.flushdb();
    await recoverTasks();
    expect(await taskQueue.getJob(`agent:${id}:0`)).toBeTruthy();
  });

  it('goes on without the website when it cannot be read', async () => {
    const { id } = await start({ website: 'https://gone.example' });
    await work(id);
    const run = await row(id);
    expect(run.status).toBe('DONE');
    expect(JSON.stringify(run.log)).toContain('could not be read');
  });

  it('needs an AI key and an own list', async () => {
    const other = await createTenant('other');
    const list = await prisma.leadList.create({ data: { userId: other.user.id, name: 'Theirs' } });
    expect((await start({ listId: list.id })).made.status).toBe(404);
    ai.enabled.value = false;
    expect((await start()).made.status).toBe(503);
  });
});

describe('small AI features', () => {
  it('fill a column only where nothing is written yet', async () => {
    const { user, call } = await start();
    const column = (
      await call('POST', '/ai-columns', { name: 'hook', prompt: 'Write one short hook.' })
    ).body;
    const [done, failed] = await prisma.lead.findMany({ where: { userId: user.id } });
    await prisma.leadAiValue.createMany({
      data: [
        { columnId: column.id, leadId: done!.id, status: 'APPROVED', value: 'Keep me' },
        { columnId: column.id, leadId: failed!.id, status: 'FAILED' },
      ],
    });
    const filled = await call('POST', `/ai-columns/${column.id}/fill`, {});
    expect(filled).toMatchObject({ status: 202, body: { queued: 1, left: 0 } });
    expect(
      await prisma.leadAiValue.findFirstOrThrow({ where: { leadId: done!.id } }),
    ).toMatchObject({ status: 'APPROVED', value: 'Keep me' });
  });

  it('wait at a limit per minute, and say so when the queue gives up', async () => {
    const { user, call } = await start();
    const column = (await call('POST', '/ai-columns', { name: 'hook', prompt: 'Write one hook.' }))
      .body;
    const lead = await prisma.lead.findFirstOrThrow({ where: { userId: user.id } });
    const value = await prisma.leadAiValue.create({
      data: { columnId: column.id, leadId: lead.id },
    });
    const busy = new HttpError(429, 'Google is busy.', 'AI_LIMIT');
    ai.askAi.mockRejectedValue(busy);
    const read = () => prisma.leadAiValue.findUniqueOrThrow({ where: { id: value.id } });
    await expect(runTask({ kind: 'aiValue', valueId: value.id })).rejects.toThrow('busy');
    expect((await read()).status).toBe('PENDING');
    await aiValueGaveUp(value.id, busy);
    expect(await read()).toMatchObject({ status: 'FAILED', error: 'Google is busy.' });
  });

  it('turn prepared answers on for new and current campaigns', async () => {
    const { user, call } = await start();
    const make = async (name: string) =>
      (await call('POST', '/campaigns', { name })).body.id as string;
    const options = async (id: string) =>
      (await prisma.campaign.findUniqueOrThrow({ where: { id } })).options;
    const before = await make('Before');
    expect(await options(before)).toMatchObject({ aiReplyDrafts: false });
    expect((await call('PUT', '/ai/reply-drafts', { on: true })).body).toMatchObject({
      campaigns: 1,
    });
    expect(await options(before)).toMatchObject({ aiReplyDrafts: true, stopOnReply: true });
    expect(await options(await make('After'))).toMatchObject({ aiReplyDrafts: true });
    expect((await call('GET', '/ai/overview')).body).toMatchObject({ leads: 2, replyDrafts: true });
    expect(user.id).toBeTruthy();
  });

  it('save checked facts once, however often they are saved', async () => {
    const { user, call } = await start();
    const items = [{ kind: 'PAGE', title: 'Price', body: 'It costs 10 dollars.' }];
    await call('POST', '/knowledge/bulk', { items });
    expect((await call('POST', '/knowledge/bulk', { items })).status).toBe(201);
    expect(await prisma.knowledgeEntry.count({ where: { userId: user.id } })).toBe(1);
  });

  it('summarise a conversation only for its own workspace', async () => {
    const { user, sender, call } = await start();
    const thread = await prisma.thread.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        contactEmail: 'maya@example.com',
        subject: 'Price',
        lastDirection: 'INBOUND',
        lastMessageAt: new Date(),
      },
    });
    expect((await call('POST', '/ai/summary', { threadId: thread.id })).status).toBe(422);
    await prisma.message.create({
      data: {
        threadId: thread.id,
        userId: user.id,
        direction: 'INBOUND',
        messageId: `<${thread.id}@example.com>`,
        fromEmail: 'maya@example.com',
        toEmail: sender.email,
        text: 'What does it cost?',
        sentAt: new Date(),
      },
    });
    const summary = { points: ['Maya asks the price.'], wants: 'The price.', nextStep: 'Tell it.' };
    ai.askAi.mockResolvedValue(summary);
    expect((await call('POST', '/ai/summary', { threadId: thread.id })).body).toEqual(summary);
    expect(ai.askAi.mock.lastCall![1].data).toContain('What does it cost?');
    const stranger = await start();
    expect((await stranger.call('POST', '/ai/summary', { threadId: thread.id })).status).toBe(404);
  });

  it('warn before launch about text in square brackets', async () => {
    const { call } = await start();
    const { id } = (await call('POST', '/campaigns', { name: 'Brackets' })).body;
    await call('PUT', `/campaigns/${id}/steps`, {
      steps: [{ waitDays: 0, variants: [{ subject: 'Hi', body: '<p>Ask [name]</p>' }] }],
    });
    const check = await call('POST', `/campaigns/${id}/preflight`);
    expect(JSON.stringify(check.body)).toContain('[name]');
  });

  it('write all steps at once for the editor', async () => {
    const { call } = await start();
    const { body } = await call('POST', '/ai/steps', { offer: 'An invoice tool', emails: 2 });
    expect(body.steps).toHaveLength(2);
    expect(body.steps[1]).toMatchObject({ subject: '', waitDays: 4 });
  });
});
