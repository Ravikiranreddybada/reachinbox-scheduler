import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { env } from '../config/env.js';
import { issueSession } from '../lib/auth.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { taskQueue } from '../queues/taskQueue.js';
import { runTask } from '../workers/taskWorker.js';
import { webhookQueue } from './activity.js';
import { keyCheck } from './ai.js';
import { activateCampaign } from './sequence.js';

const ai = vi.hoisted(() => ({ askClaude: vi.fn(), enabled: { value: false } }));
vi.mock('./ai.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./ai.js')>();
  return { ...real, askClaude: ai.askClaude, aiEnabledFor: async () => ai.enabled.value };
});
const sheet = vi.hoisted(() => ({ csv: '', fail: '' }));
vi.mock('../lib/safeHttp.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/safeHttp.js')>();
  return {
    ...real,
    fetchPage: async (url: string, accept?: RegExp) => {
      if (!url.startsWith('https://docs.google.com/')) return real.fetchPage(url, accept);
      if (sheet.fail) throw new Error(sheet.fail);
      return { url, status: 200, contentType: 'text/csv', text: sheet.csv };
    },
  };
});

let app: Server;
let origin: string;
let site: Server;
let siteUrl: string;
beforeAll(async () => {
  ({ server: app, origin } = startApp());
  site = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(
      '<html><head><title>Rocket Co</title><meta name="description" content="We make rockets for small teams."></head><body><p>Payroll for rocket crews.</p></body></html>',
    );
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
});
beforeEach(async () => {
  await redis.flushdb();
  ai.askClaude.mockReset();
  ai.enabled.value = false;
  sheet.fail = '';
});
afterAll(async () => {
  app.close();
  site.close();
  await Promise.all([
    emailQueue.close(),
    searchSyncQueue.close(),
    webhookQueue.close(),
    taskQueue.close(),
  ]);
  await prisma.$disconnect();
  await redis.quit();
});

const withPrivateHosts = async <T>(run: () => Promise<T>) => {
  const allowed = env.ALLOW_PRIVATE_HOSTS;
  env.ALLOW_PRIVATE_HOSTS = true;
  try {
    return await run();
  } finally {
    env.ALLOW_PRIVATE_HOSTS = allowed;
  }
};

describe('bring your own AI key', () => {
  it('stores the key encrypted, checks it first, and never returns it', async () => {
    const { user } = await createTenant('byok');
    const call = await signedIn(origin, user.id);
    const verify = keyCheck.verify;
    keyCheck.verify = async (key) => (key.includes('bad') ? 'rejected' : 'ok');
    try {
      expect((await call('PUT', '/ai/key', { apiKey: 'sk-ant-bad-0000000000000000' })).status).toBe(
        422,
      );
      const secret = 'sk-ant-good-1234567890abcdef';
      const saved = await call('PUT', '/ai/key', { apiKey: secret });
      expect(saved.status).toBe(200);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(row.aiKey).toMatch(/^enc:v1:/);
      expect(row.aiKey).not.toContain(secret);
      const state = await call('GET', '/ai');
      expect(state.body).toMatchObject({ enabled: true, source: 'workspace' });
      expect(JSON.stringify(state.body)).not.toContain('sk-ant');
      const audit = await prisma.auditLog.findFirst({
        where: { workspaceId: user.id, action: 'ai.key_set' },
      });
      expect(audit?.details).toEqual({ last4: 'cdef' });

      const removed = await call('DELETE', '/ai/key');
      expect(removed.body).toMatchObject({ keySetAt: null });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).aiKey).toBeNull();
    } finally {
      keyCheck.verify = verify;
    }
  });
});

describe('website research', () => {
  it('reads the site through the guarded fetch and keeps the page summary without AI', async () => {
    const { user } = await createTenant('research');
    const call = await signedIn(origin, user.id);
    const [site1, gmail] = await Promise.all([
      prisma.lead.create({
        data: { userId: user.id, email: 'ana@rocket.example', website: siteUrl },
      }),
      prisma.lead.create({ data: { userId: user.id, email: 'bob@gmail.com' } }),
    ]);
    const asked = await call('POST', '/leads/research', { ids: [site1.id, gmail.id] });
    expect(asked.body).toEqual({ queued: 1, failed: 1 });

    // Without the test switch the guard refuses a private address.
    await runTask({ kind: 'research', leadId: site1.id });
    expect(await prisma.leadResearch.findUnique({ where: { leadId: site1.id } })).toMatchObject({
      status: 'FAILED',
      error: expect.stringMatching(/public internet/),
    });

    await call('POST', '/leads/research', { ids: [site1.id] });
    await withPrivateHosts(() => runTask({ kind: 'research', leadId: site1.id }));
    expect(await prisma.leadResearch.findUnique({ where: { leadId: site1.id } })).toMatchObject({
      status: 'OK',
      title: 'Rocket Co',
      summary: 'We make rockets for small teams.',
      method: 'page',
    });
    expect(ai.askClaude).not.toHaveBeenCalled();
    expect((await prisma.leadResearch.findUnique({ where: { leadId: gmail.id } }))?.error).toMatch(
      /no website/,
    );
  });
});

describe('AI columns', () => {
  it('drafts a first line with its source and copies it only after approval', async () => {
    const { user } = await createTenant('columns');
    const call = await signedIn(origin, user.id);
    const lead = await prisma.lead.create({
      data: {
        userId: user.id,
        email: 'ana@rocket.example',
        website: siteUrl,
        custom: { plan: 'pro' },
      },
    });
    const column = await call('POST', '/ai-columns', {
      name: 'first_line',
      prompt: 'Write one opening line about their website.',
    });
    expect(column.status).toBe(201);
    expect(
      (await call('POST', `/ai-columns/${column.body.id}/run`, { leadIds: [lead.id] })).status,
    ).toBe(503);

    ai.enabled.value = true;
    ai.askClaude.mockImplementation(async (_userId: string, request: { task: string }) =>
      request.task.startsWith('Summarise')
        ? { summary: 'Rockets for small teams.' }
        : { value: 'Your rockets for small teams caught my eye.', usedWebsite: true },
    );
    expect(
      (await call('POST', `/ai-columns/${column.body.id}/run`, { leadIds: [lead.id] })).status,
    ).toBe(202);
    const value = await prisma.leadAiValue.findFirstOrThrow({ where: { leadId: lead.id } });
    await withPrivateHosts(() => runTask({ kind: 'aiValue', valueId: value.id }));

    const draft = await prisma.leadAiValue.findUniqueOrThrow({ where: { id: value.id } });
    expect(draft).toMatchObject({ status: 'DRAFT', source: siteUrl });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).custom).toEqual({
      plan: 'pro',
    });

    await call('POST', '/ai-columns/values/review', { ids: [value.id], action: 'approve' });
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).custom).toEqual({
      plan: 'pro',
      first_line: 'Your rockets for small teams caught my eye.',
      first_line_source: siteUrl,
    });
    const listed = await call('GET', '/ai-columns');
    expect(listed.body.items[0].counts).toEqual({ APPROVED: 1 });
  });
});

describe('lead filters and exports', () => {
  it('filters by engagement, exports with escaped cells, and keeps the history', async () => {
    const { user, campaign } = await createSequence(2);
    await activateCampaign(campaign.id);
    const lead0 = await prisma.lead.findFirstOrThrow({
      where: { userId: user.id, email: { startsWith: 'lead0' } },
    });
    await prisma.lead.update({ where: { id: lead0.id }, data: { company: '=HYPERLINK("x")' } });
    await prisma.email.updateMany({
      where: { campaignId: campaign.id, recipient: lead0.email },
      data: { openedAt: new Date() },
    });
    const call = await signedIn(origin, user.id);
    const opened = await call('GET', `/leads?engagement=opened&campaignId=${campaign.id}`);
    expect(opened.body.items.map((row: { email: string }) => row.email)).toEqual([lead0.email]);
    expect((await call('GET', '/leads?engagement=replied')).body.total).toBe(0);

    const response = await fetch(`${origin}/api/leads/export?engagement=opened`, {
      headers: { cookie: `session=${await issueSession(user.id)}` },
    });
    const csv = await response.text();
    expect(response.headers.get('content-type')).toMatch(/text\/csv/);
    expect(csv.split('\n')[0]).toBe(
      'email,firstName,lastName,company,title,location,phone,website,linkedin',
    );
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv.trim().split('\n')).toHaveLength(2);

    const history = await call('GET', '/leads/exports');
    expect(history.body.items[0]).toMatchObject({
      rows: 1,
      filters: { engagement: 'opened' },
      chips: ['Opened an email'],
    });
  });

  it('understands plain words, matches short titles whole, and searches the research text', async () => {
    const { user } = await createTenant('search');
    const call = await signedIn(origin, user.id);
    const [cto] = await Promise.all([
      prisma.lead.create({
        data: { userId: user.id, email: 'c@a.example', title: 'CTO', location: 'Oslo' },
      }),
      prisma.lead.create({
        data: { userId: user.id, email: 'd@a.example', title: 'Director', location: 'Oslo' },
      }),
    ]);
    const read = await call('POST', '/leads/interpret', { text: 'CTOs in Oslo' });
    expect(read.body).toMatchObject({
      filters: { title: 'CTO', location: 'Oslo' },
      method: 'rules',
    });
    const found = await call('GET', '/leads?title=CTO&location=Oslo');
    expect(found.body.items.map((row: { id: string }) => row.id)).toEqual([cto!.id]);

    await prisma.leadResearch.create({
      data: {
        leadId: cto!.id,
        url: 'https://a.example',
        summary: 'Payroll software for crews.',
        status: 'OK',
      },
    });
    const text = await call('GET', '/leads?text=payroll');
    expect(text.body.items.map((row: { id: string }) => row.id)).toEqual([cto!.id]);
  });
});

describe('Google Sheets import', () => {
  const link =
    'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';

  it('imports, refreshes without deleting, plans the next run, and ignores a stale run', async () => {
    const { user } = await createTenant('sheets');
    const call = await signedIn(origin, user.id);
    const list = await prisma.leadList.create({ data: { userId: user.id, name: 'Sheet' } });
    expect(
      (await call('POST', '/lead-sheets', { url: link, listId: list.id, refreshHours: 1 })).status,
    ).toBe(422);
    expect(
      (await call('POST', '/lead-sheets', { url: 'https://example.com/x', listId: list.id }))
        .status,
    ).toBe(422);

    sheet.csv = 'Email,First Name,Company\na@s.example,Ana,One\nb@s.example,Bo,Two\n';
    const created = await call('POST', '/lead-sheets', {
      url: link,
      listId: list.id,
      refreshHours: 24,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    await runTask({ kind: 'sheetSync', sheetId: id });
    expect(await prisma.leadSheet.findUniqueOrThrow({ where: { id } })).toMatchObject({
      lastStatus: 'ok',
      lastAdded: 2,
    });
    expect(await prisma.leadListMember.count({ where: { listId: list.id } })).toBe(2);

    sheet.csv = 'Email,First Name,Company\nb@s.example,,Two Inc\nc@s.example,Cy,Three\n';
    await runTask({ kind: 'sheetSync', sheetId: id });
    const after = await prisma.leadSheet.findUniqueOrThrow({ where: { id } });
    expect(after).toMatchObject({ lastAdded: 1, lastUpdated: 1 });
    expect(await prisma.lead.count({ where: { userId: user.id } })).toBe(3);
    expect(
      await prisma.lead.findFirst({ where: { userId: user.id, email: 'b@s.example' } }),
    ).toMatchObject({
      firstName: 'Bo',
      company: 'Two Inc',
    });

    const due = after.nextRefreshAt!.getTime();
    expect(await taskQueue.getJobState(`sheet:${id}:${due}`)).toBe('delayed');
    await runTask({ kind: 'sheetSync', sheetId: id, due: due - 1 });
    expect((await prisma.leadSheet.findUniqueOrThrow({ where: { id } })).lastRunAt).toEqual(
      after.lastRunAt,
    );

    sheet.fail = 'The address gave text/html; charset=utf-8, not a page.';
    await runTask({ kind: 'sheetSync', sheetId: id });
    expect((await prisma.leadSheet.findUniqueOrThrow({ where: { id } })).lastError).toMatch(
      /Anyone with the link/,
    );
  });
});
