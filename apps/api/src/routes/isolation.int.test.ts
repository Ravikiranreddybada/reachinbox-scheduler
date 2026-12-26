import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { createApp } from '../app.js';
import { issueSession } from '../lib/auth.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { taskQueue } from '../queues/taskQueue.js';
import { webhookQueue } from '../services/activity.js';

/**
 * Tenant isolation (S12): one workspace's ids never reach another workspace.
 * Every route of the real app that takes an id in its path is called by a
 * stranger with real ids from another workspace, and every list route is read
 * by that stranger. Nothing may succeed, nothing may leak and nothing may change.
 */
let server: Server;
let origin: string;
beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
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

type Route = { method: string; path: string };
function allRoutes(): Route[] {
  type Layer = {
    route?: { path: string; methods: Record<string, boolean> };
    name?: string;
    regexp?: RegExp;
    handle?: { stack?: Layer[] };
  };
  const found: Route[] = [];
  const mountOf = (layer: Layer) =>
    (layer.regexp?.source ?? '')
      .replace(/^\^/, '')
      .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
      .replace(/\\\//g, '/');
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          if (['head', 'options', '_all'].includes(method)) continue;
          found.push({ method: method.toUpperCase(), path: `${prefix}${layer.route.path}` });
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        walk(layer.handle.stack, `${prefix}${mountOf(layer)}`);
      }
    }
  };
  walk((createApp() as unknown as { _router: { stack: Layer[] } })._router.stack, '');
  return found.filter((route) => route.path.startsWith('/api/'));
}

/** Routes about the signed-in person or the workspace list, which check themselves. */
const OWN_VIEW = /^\/api\/(workspaces|account|events|settings|push|notifications|home|hubspot)/;
/** The first path part decides which table an `:id` belongs to. */
const TABLE: Record<string, string> = {
  emails: 'email',
  attachments: 'attachment',
  senders: 'sender',
  suppressions: 'suppression',
  campaigns: 'campaign',
  leads: 'lead',
  'lead-lists': 'leadList',
  threads: 'thread',
  templates: 'template',
  signatures: 'signature',
  'saved-searches': 'savedSearch',
  blocklist: 'blockedDomain',
  webhooks: 'webhook',
  websites: 'website',
  'placement-tests': 'placementTest',
  'schedule-templates': 'scheduleTemplate',
  'api-keys': 'apiKey',
  'ai-columns': 'aiColumn',
  'ai-runs': 'agentRun',
  'lead-sheets': 'leadSheet',
  knowledge: 'knowledgeEntry',
  'reply-drafts': 'replyDraft',
  deals: 'deal',
  commands: 'commandPlan',
};

type Delegate = {
  findMany(args: object): Promise<Array<Record<string, unknown>>>;
};
const table = (name: string) => (prisma as unknown as Record<string, Delegate>)[name]!;
const ownerField = (name: string) => (name === 'commandPlan' ? 'workspaceId' : 'userId');

async function seed() {
  const a = await createSequence(2);
  const userId = a.user.id;
  const call = await signedIn(origin, userId);
  for (const [path, body] of [
    ['/lead-lists', { name: 'List A' }],
    ['/templates', { name: 'Template A', body: '<p>Hi</p>' }],
    ['/signatures', { name: 'Signature A' }],
    ['/saved-searches', { name: 'Search A', filters: {} }],
    ['/websites', { domain: 'a-site.example' }],
    ['/api-keys', { name: 'Key A' }],
    ['/knowledge', { kind: 'FAQ', title: 'Hours', body: 'We answer from 9 to 5.' }],
    ['/ai-columns', { name: 'hook', prompt: 'Write a one line hook about the lead.' }],
    ['/blocklist', { entries: ['blocked-a.example'] }],
    ['/suppressions', { email: 'nobody-a@example.com' }],
    ['/webhooks', { url: 'https://hooks.example/a', events: ['email.sent'] }],
  ] as const) {
    const made = await call('POST', path, body);
    expect([path, made.status]).toEqual([path, expect.any(Number)]);
    if (made.status >= 300) throw new Error(`Seed ${path} failed: ${JSON.stringify(made.body)}`);
  }
  const lead = await prisma.lead.findFirstOrThrow({ where: { userId } });
  await prisma.email.createMany({
    data: [
      {
        userId,
        senderId: a.sender.id,
        campaignId: a.campaign.id,
        recipient: 'target-a@example.com',
        subject: 'Hello',
        scheduledAt: new Date(Date.now() + 3_600_000),
        idempotencyKey: randomUUID(),
      },
    ],
  });
  const email = await prisma.email.findFirstOrThrow({ where: { userId } });
  const thread = await prisma.thread.create({
    data: {
      userId,
      senderId: a.sender.id,
      leadId: lead.id,
      contactEmail: 'target-a@example.com',
      subject: 'Re: Hello',
      lastDirection: 'INBOUND',
      lastMessageAt: new Date(),
    },
  });
  await prisma.message.create({
    data: {
      threadId: thread.id,
      userId,
      direction: 'INBOUND',
      messageId: `<${randomUUID()}@example.com>`,
      fromEmail: 'target-a@example.com',
      toEmail: a.sender.email,
      sentAt: new Date(),
    },
  });
  await prisma.deal.create({
    data: { userId, threadId: thread.id, leadId: lead.id, name: 'Deal A', stage: 'Interested' },
  });
  await prisma.replyDraft.create({ data: { userId, threadId: thread.id, body: 'Draft A' } });
  await prisma.placementTest.create({ data: { userId, name: 'Placement A', subject: 'Test' } });
  await prisma.scheduleTemplate.create({
    data: { userId, name: 'Schedule A', schedule: { timezone: 'UTC' } },
  });
  await prisma.attachment.create({
    data: { userId, filename: 'a.txt', contentType: 'text/plain', size: 1, data: Buffer.from('a') },
  });
  await prisma.leadSheet.create({
    data: { userId, url: 'https://docs.google.com/spreadsheets/d/a/edit', sheetId: 'a' },
  });
  await prisma.agentRun.create({
    data: { userId, brief: { goal: 'Sell to agencies' }, node: 'plan', status: 'FAILED' },
  });
  await prisma.commandPlan.create({
    data: {
      workspaceId: userId,
      accountId: userId,
      request: 'Pause every campaign',
      planner: 'rules',
      steps: [
        {
          action: 'pause_campaign',
          title: 'Pause',
          input: { campaignId: a.campaign.id },
          sends: false,
        },
      ],
    },
  });
  return { ...a, lead, email };
}

/** Everything the owner has, as text, so a change anywhere shows up. */
async function snapshot(userId: string) {
  const out: Record<string, string> = {};
  for (const name of new Set(Object.values(TABLE))) {
    const rows = await table(name).findMany({
      where: { [ownerField(name)]: userId },
      orderBy: { id: 'asc' },
    });
    out[name] = JSON.stringify(rows, (_k, v) => (typeof v === 'bigint' ? String(v) : v));
  }
  const campaign = await prisma.campaign.findMany({ where: { userId }, select: { status: true } });
  out.campaignStatus = JSON.stringify(campaign);
  return out;
}

describe('tenant isolation', () => {
  it('lets a stranger do nothing with another workspace’s ids, on every route', async () => {
    const a = await seed();
    const b = await createTenant('stranger');
    const cookie = `session=${await issueSession(b.user.id)}`;
    const aSession = `session=${await issueSession(a.user.id)}`;

    // Real ids of the first workspace, by table.
    const ids: Record<string, string> = {};
    for (const name of new Set(Object.values(TABLE))) {
      const row = (
        await table(name).findMany({ where: { [ownerField(name)]: a.user.id }, take: 1 })
      )[0];
      if (row) ids[name] = String(row.id);
    }
    const missing = [...new Set(Object.values(TABLE))].filter((name) => !ids[name]);
    expect(missing).toEqual([]);
    const allIds = Object.values(ids).concat([a.lead.id, a.email.id, a.sender.id, a.user.id]);

    const request = async (method: string, path: string, jar = cookie) => {
      const response = await fetch(`${origin}${path}`, {
        method,
        headers: { cookie: jar, 'content-type': 'application/json' },
        ...(method === 'GET' ? {} : { body: '{}' }),
        signal: AbortSignal.timeout(20_000),
      });
      return { status: response.status, text: await response.text() };
    };

    const before = await snapshot(a.user.id);
    const problems: string[] = [];
    let withIds = 0;
    let lists = 0;
    for (const route of allRoutes()) {
      if (OWN_VIEW.test(route.path) || route.path.startsWith('/api/ai/')) continue;
      const params = route.path.match(/:\w+/g) ?? [];
      if (!params.length) {
        if (route.method !== 'GET') continue;
        lists += 1;
        const { status, text } = await request('GET', route.path.replace(/\/$/, '') || '/');
        const leaked = allIds.filter((id) => text.includes(id));
        if (status >= 500 || leaked.length) {
          problems.push(
            `GET ${route.path} -> ${status}${leaked.length ? ` leaked ${leaked[0]}` : ''}`,
          );
        }
        continue;
      }
      const prefix = route.path.split('/')[2]!;
      const owned = ids[TABLE[prefix] ?? ''];
      const path = route.path.replace(/:(\w+)/g, (_, name: string) =>
        name === 'leadId'
          ? a.lead.id
          : name === 'emailId'
            ? a.email.id
            : name === 'id' && owned
              ? owned
              : randomUUID(),
      );
      withIds += 1;
      const { status, text } = await request(route.method, path.replace(/\/$/, ''));
      const leaked = allIds.filter(
        (id) => text.replace(path, '').includes(id) && !path.includes(id),
      );
      const refused = (status >= 400 && status < 500) || status === 503;
      if (!refused || leaked.length) {
        problems.push(`${route.method} ${path} -> ${status}${leaked.length ? ' leaked' : ''}`);
      }
    }
    expect(withIds).toBeGreaterThan(70);
    expect(lists).toBeGreaterThan(15);
    expect(problems).toEqual([]);
    expect(await snapshot(a.user.id)).toEqual(before);

    // Control: the owner reaches the same ids, so the refusals above are about ownership.
    for (const [method, path] of [
      ['GET', `/api/campaigns/${a.campaign.id}`],
      ['GET', `/api/threads/${ids.thread}`],
      ['GET', `/api/emails/${a.email.id}`],
    ] as const) {
      expect([path, (await request(method, path, aSession)).status]).toEqual([path, 200]);
    }
  });

  it('changes nothing when a stranger sends real ids in a body', async () => {
    const a = await seed();
    const b = await createTenant('stranger-body');
    const call = await signedIn(origin, b.user.id);
    const before = await snapshot(a.user.id);
    const own = await prisma.lead.create({
      data: { userId: b.user.id, email: 'mine@example.com' },
    });
    const thread = await prisma.thread.findFirstOrThrow({ where: { userId: a.user.id } });
    const draft = await prisma.replyDraft.findFirstOrThrow({ where: { userId: a.user.id } });

    const attempts = [
      ['POST', '/campaigns/bulk', { action: 'delete', ids: [a.campaign.id] }],
      ['POST', '/senders/bulk', { action: 'delete', ids: [a.sender.id] }],
      ['POST', '/leads/delete', { ids: [a.lead.id] }],
      ['PATCH', `/campaigns/${a.campaign.id}`, { name: 'Taken over' }],
      ['PATCH', `/leads/${a.lead.id}`, { firstName: 'Taken' }],
      ['PATCH', `/senders/${a.sender.id}`, { active: false }],
      ['PATCH', `/threads/${thread.id}`, { tag: 'Interested' }],
      ['PATCH', '/threads', { ids: [thread.id], done: true }],
      ['POST', `/threads/${thread.id}/reply`, { body: 'Hi', idempotencyKey: randomUUID() }],
      ['POST', `/reply-drafts/${draft.id}/approve`, {}],
      ['POST', `/campaigns/${a.campaign.id}/leads`, { leadIds: [a.lead.id] }],
      ['POST', `/campaigns/${a.campaign.id}/launch`, {}],
      ['POST', `/threads/${thread.id}/lead`, { leadId: own.id }],
    ] as const;
    const wrong: string[] = [];
    for (const [method, path, body] of attempts) {
      const result = await call(method, path, body);
      // A bulk call may answer 200 with a refusal per id or a count of 0. The snapshot below proves nothing changed.
      const refused =
        result.status >= 400 || /not found|"deleted":0/i.test(JSON.stringify(result.body));
      if (!refused) wrong.push(`${method} ${path} -> ${result.status}`);
    }
    expect(wrong).toEqual([]);
    expect(await snapshot(a.user.id)).toEqual(before);

    // The two ways to add leads to a campaign of someone else's do not attach a lead of one's own.
    const attached = await prisma.campaignLead.count({
      where: { campaignId: a.campaign.id, leadId: own.id },
    });
    expect(attached).toBe(0);
  });

  it('keeps command plans inside their workspace and with their maker', async () => {
    const a = await seed();
    const b = await createTenant('stranger-plan');
    const asA = await signedIn(origin, a.user.id);
    const asB = await signedIn(origin, b.user.id);
    const plan = (await asA('POST', '/commands', { request: 'Pause every campaign' })).body;
    expect(plan.steps).toHaveLength(0); // the sequence campaign is a draft: nothing to pause
    const made = await prisma.commandPlan.findFirstOrThrow({ where: { workspaceId: a.user.id } });
    expect((await asB('GET', '/commands')).body.items).toEqual([]);
    expect((await asB('POST', `/commands/${made.id}/approve`)).status).toBe(404);
    expect((await asB('POST', `/commands/${made.id}/cancel`)).status).toBe(404);
  });
});
