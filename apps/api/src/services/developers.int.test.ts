import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { taskQueue } from '../queues/taskQueue.js';
import { webhookQueue } from './activity.js';
import { replayDeliveries } from './webhookReplay.js';
import { HUBSPOT_API, recoverHubspot, runHubspotSync } from './hubspot.js';

let server: Server;
let origin: string;
beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
});
afterEach(() => vi.unstubAllGlobals());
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

type Scope = 'READ' | 'WRITE' | 'SEND';
async function keyFor(userId: string, scope?: Scope) {
  const api = await signedIn(origin, userId);
  const made = await api('POST', '/api-keys', {
    name: scope ?? 'default',
    ...(scope ? { scope } : {}),
  });
  expect(made.status).toBe(201);
  return made.body as { key: string; scope: Scope };
}
const withKey = (key: string) => async (method: string, path: string, body?: unknown) => {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

/** Lets the app's own loopback calls through and fakes everything else. */
function fakeOutside(handler: (url: string, init: RequestInit) => Promise<Response> | Response) {
  const real = globalThis.fetch;
  const outside = vi.fn(handler);
  vi.stubGlobal('fetch', (url: string | URL, init: RequestInit = {}) =>
    String(url).startsWith('http://127.0.0.1') ? real(url, init) : outside(String(url), init),
  );
  return outside;
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('scoped API keys (#53)', () => {
  it('starts read only, and only a send key can send', async () => {
    const { user, campaign } = await createSequence(1);
    const read = await keyFor(user.id);
    expect(read.scope).toBe('READ');
    const write = await keyFor(user.id, 'WRITE');
    const send = await keyFor(user.id, 'SEND');

    const asRead = withKey(read.key);
    expect((await asRead('GET', '/api/leads')).status).toBe(200);
    const denied = await asRead('POST', '/api/leads', { email: 'new@lead.example' });
    expect(denied).toMatchObject({ status: 403, body: { code: 'KEY_SCOPE' } });

    const asWrite = withKey(write.key);
    expect((await asWrite('POST', '/api/leads', { email: 'new@lead.example' })).status).toBe(201);
    expect(
      (await asWrite('POST', '/api/campaigns/bulk', { action: 'pause', ids: [campaign.id] }))
        .status,
    ).toBe(200);
    for (const [path, body] of [
      [`/api/campaigns/${campaign.id}/launch`, {}],
      [`/api/campaigns/${campaign.id}/leads`, { leadIds: [campaign.id] }],
      ['/api/campaigns/bulk', { action: 'resume', ids: [campaign.id] }],
    ] as const) {
      const result = await asWrite('POST', path, body);
      expect([path, result.status, result.body.code]).toEqual([path, 403, 'KEY_SCOPE']);
    }
    expect(await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({
      status: 'DRAFT',
    });

    const launched = await withKey(send.key)('POST', `/api/campaigns/${campaign.id}/launch`);
    expect(launched.status).toBe(200);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe(
      'ACTIVE',
    );
  });

  it('never gives a key more than its maker’s role', async () => {
    const owner = await createTenant('scope-owner');
    const viewer = await createTenant('scope-viewer');
    await prisma.workspaceMember.create({
      data: { workspaceId: owner.user.id, userId: viewer.user.id, role: 'VIEWER' },
    });
    const { hashApiKey } = await import('../lib/auth.js');
    const key = 'ri_send-key-of-a-viewer';
    await prisma.apiKey.create({
      data: {
        userId: owner.user.id,
        createdById: viewer.user.id,
        name: 'Viewer send',
        prefix: 'ri_send',
        hash: hashApiKey(key),
        scope: 'SEND',
      },
    });
    const result = await withKey(key)('POST', '/api/leads', { email: 'x@lead.example' });
    expect(result).toMatchObject({ status: 403, body: { code: 'ROLE_FORBIDDEN' } });
  });
});

describe('MCP server (E03)', () => {
  const rpc = (key: string | null, body: unknown) =>
    fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify(body),
    });
  const call = async (key: string, name: string, args: object = {}) =>
    (
      await (
        await rpc(key, {
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: { name, arguments: args },
        })
      ).json()
    ).result as {
      isError?: boolean;
      content: Array<{ text: string }>;
      structuredContent?: { body: unknown };
    };

  it('needs an API key, never a browser session', async () => {
    const response = await rpc(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect((await rpc('ri_wrong', { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401);
  });

  it('starts, lists tools, and answers notifications with 202', async () => {
    const { user } = await createTenant('mcp');
    const { key } = await keyFor(user.id);
    const init = await (
      await rpc(key, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18' },
      })
    ).json();
    expect(init.result).toMatchObject({
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
    });
    expect((await rpc(key, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(
      202,
    );
    const list = await (await rpc(key, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    const names = list.result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(['list_campaigns', 'launch_campaign', 'reply_to_thread']),
    );
    const launch = list.result.tools.find(
      (tool: { name: string }) => tool.name === 'launch_campaign',
    );
    expect(launch.inputSchema).toMatchObject({ type: 'object', required: ['campaignId'] });
    const unknown = await (
      await rpc(key, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'drop_everything' },
      })
    ).json();
    expect(unknown.error.code).toBe(-32602);
  });

  it('runs each tool with the key’s own scope and workspace', async () => {
    const { user, campaign } = await createSequence(1);
    const other = await createSequence(1);
    const read = await keyFor(user.id);
    const write = await keyFor(user.id, 'WRITE');
    const send = await keyFor(user.id, 'SEND');

    const listed = await call(read.key, 'list_campaigns');
    expect(listed.isError).toBeUndefined();
    expect(JSON.stringify(listed.structuredContent)).toContain(campaign.id);
    expect(JSON.stringify(listed.structuredContent)).not.toContain(other.campaign.id);
    expect((await call(read.key, 'get_campaign', { campaignId: other.campaign.id })).isError).toBe(
      true,
    );

    const created = await call(read.key, 'create_campaign', { name: 'From an agent' });
    expect(created).toMatchObject({ isError: true });
    expect(created.content[0]!.text).toContain('read only');

    const bad = await call(write.key, 'create_campaign', { name: '' });
    expect(bad.isError).toBe(true);
    expect(
      (await call(write.key, 'create_campaign', { name: 'From an agent' })).isError,
    ).toBeUndefined();

    const blocked = await call(write.key, 'launch_campaign', { campaignId: campaign.id });
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0]!.text).toContain('cannot send');
    expect(
      (await call(send.key, 'launch_campaign', { campaignId: campaign.id })).isError,
    ).toBeUndefined();
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe(
      'ACTIVE',
    );

    // The tool calls are audited like any API write.
    expect(
      await prisma.auditLog.count({ where: { workspaceId: user.id, viaApiKey: true } }),
    ).toBeGreaterThanOrEqual(2);
  });
});

describe('webhook replay (#54)', () => {
  async function hookWithLog() {
    const { user } = await createTenant('replay');
    const hook = await prisma.webhook.create({
      data: {
        userId: user.id,
        url: 'https://hooks.example/in',
        events: ['email.sent'],
        secret: encryptSecret('s'),
      },
    });
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const failed = await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event: 'email.sent',
        payload: { event: 'email.sent', data: { n: 1 } },
        status: 'FAILED',
        createdAt: at(30),
      },
    });
    const fixed = await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event: 'email.sent',
        payload: { event: 'email.sent', data: { n: 2 } },
        status: 'FAILED',
        createdAt: at(20),
      },
    });
    await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event: 'email.sent',
        payload: { event: 'email.sent' },
        status: 'DELIVERED',
        replayOfId: fixed.id,
      },
    });
    await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event: 'email.sent',
        payload: { event: 'email.sent' },
        status: 'DELIVERED',
        createdAt: at(10),
      },
    });
    return { user, hook, failed, fixed };
  }

  it('sends one stored delivery again as a new delivery', async () => {
    const { user, hook, failed } = await hookWithLog();
    const api = await signedIn(origin, user.id);
    const result = await api('POST', `/webhooks/${hook.id}/deliveries/${failed.id}/replay`);
    expect(result.status).toBe(202);
    const copy = await prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: result.body.deliveryId },
    });
    expect(copy).toMatchObject({ replayOfId: failed.id, status: 'PENDING', event: 'email.sent' });
    expect(copy.payload).toEqual({ event: 'email.sent', data: { n: 1 }, replayOf: failed.id });
    expect(await webhookQueue.getJob(copy.id)).toBeTruthy();
    expect(
      (await prisma.webhookDelivery.findUniqueOrThrow({ where: { id: failed.id } })).status,
    ).toBe('FAILED');
  });

  it('sends a delivery that still waits for its next try now, without a second one', async () => {
    const { user, hook, failed } = await hookWithLog();
    const api = await signedIn(origin, user.id);
    const job = await webhookQueue.add(
      'post',
      { deliveryId: failed.id },
      { jobId: failed.id, delay: 600_000 },
    );
    const before = await prisma.webhookDelivery.count({ where: { webhookId: hook.id } });

    expect(await api('POST', `/webhooks/${hook.id}/replay`, {})).toMatchObject({
      status: 202,
      body: { replayed: 1 },
    });
    expect(await job.getState()).toBe('waiting');
    // A second press finds it on its way.
    expect(await api('POST', `/webhooks/${hook.id}/replay`, {})).toMatchObject({
      body: { replayed: 0, underway: 1 },
    });
    const single = await api('POST', `/webhooks/${hook.id}/deliveries/${failed.id}/replay`);
    expect(single).toMatchObject({ status: 202, body: { deliveryId: failed.id } });
    expect(await prisma.webhookDelivery.count({ where: { webhookId: hook.id } })).toBe(before);
  });

  it('makes one copy however often or how fast a replay is pressed', async () => {
    const { user, hook, failed } = await hookWithLog();
    const api = await signedIn(origin, user.id);
    const one = `/webhooks/${hook.id}/deliveries/${failed.id}/replay`;
    const answers = await Promise.all([
      api('POST', `/webhooks/${hook.id}/replay`, {}),
      api('POST', `/webhooks/${hook.id}/replay`, {}),
      api('POST', one),
      api('POST', one),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual([202, 202, 202, 202]);
    const copies = await prisma.webhookDelivery.findMany({ where: { replayOfId: failed.id } });
    expect(copies).toHaveLength(1);

    // The copy failed for good too: the event goes once, not once per row.
    await prisma.webhookDelivery.update({
      where: { id: copies[0]!.id },
      data: { status: 'FAILED' },
    });
    await (await webhookQueue.getJob(copies[0]!.id))!.remove();
    expect(await api('POST', `/webhooks/${hook.id}/replay`, {})).toMatchObject({
      body: { replayed: 1 },
    });
    const all = await prisma.webhookDelivery.findMany({ where: { replayOfId: failed.id } });
    expect(all.map((row) => row.status).sort()).toEqual(['FAILED', 'PENDING']);
  });

  it('makes no copy when a waiting try arrives while the replay runs', async () => {
    const { hook, failed } = await hookWithLog();
    // The job ends between the read of the log and the look at the queue.
    const look = vi.spyOn(webhookQueue, 'getJob').mockImplementation(async () => {
      await prisma.webhookDelivery.update({
        where: { id: failed.id },
        data: { status: 'DELIVERED', deliveredAt: new Date() },
      });
      return undefined;
    });
    const result = await replayDeliveries(hook.id, [failed], { skipArrived: true });
    look.mockRestore();
    expect(result).toEqual({ sent: [], underway: [failed.id] });
    expect(await prisma.webhookDelivery.count({ where: { replayOfId: failed.id } })).toBe(0);
  });

  it('replays failed deliveries since a time, but not one already replayed and delivered', async () => {
    const { user, hook, failed } = await hookWithLog();
    const api = await signedIn(origin, user.id);
    const result = await api('POST', `/webhooks/${hook.id}/replay`, {
      since: new Date(Date.now() - 3_600_000).toISOString(),
    });
    expect(result).toMatchObject({ status: 202, body: { replayed: 1 } });
    const copies = await prisma.webhookDelivery.findMany({
      where: { webhookId: hook.id, status: 'PENDING' },
    });
    expect(copies.map((row) => row.replayOfId)).toEqual([failed.id]);

    const stranger = await createTenant('replay-stranger');
    const theirs = await signedIn(origin, stranger.user.id);
    expect((await theirs('POST', `/webhooks/${hook.id}/replay`, {})).status).toBe(404);
    expect(
      (await theirs('POST', `/webhooks/${hook.id}/deliveries/${failed.id}/replay`)).status,
    ).toBe(404);
  });
});

describe('HubSpot sync (E11)', () => {
  const TOKEN = 'pat-eu1-0000-1111-2222-333344445555';

  async function connected() {
    const { user, campaign } = await createSequence(1);
    const lead = await prisma.lead.findFirstOrThrow({ where: { userId: user.id } });
    const thread = await prisma.thread.create({
      data: {
        userId: user.id,
        leadId: lead.id,
        contactEmail: lead.email,
        lastDirection: 'INBOUND',
        lastMessageAt: new Date(),
        campaignId: campaign.id,
      },
    });
    return { user, lead, thread };
  }

  it('checks the token with HubSpot, stores it encrypted and never returns it', async () => {
    const { user } = await connected();
    const api = await signedIn(origin, user.id);
    const hubspot = fakeOutside((url, init) => {
      const auth = new Headers(init.headers).get('authorization');
      if (url === `${HUBSPOT_API}/account-info/v3/details` && auth === `Bearer ${TOKEN}`) {
        return json(200, { portalId: 4242 });
      }
      return json(401, { message: 'Authentication credentials not found.' });
    });
    const refused = await api('PUT', '/hubspot', { token: 'pat-eu1-wrong-wrong-wrong-wrong' });
    expect(refused).toMatchObject({ status: 400, body: { code: 'HUBSPOT_TOKEN' } });
    const ok = await api('PUT', '/hubspot', { token: TOKEN });
    expect(ok).toMatchObject({
      status: 200,
      body: { connection: { portalId: 4242, syncInterested: true } },
    });
    expect(hubspot).toHaveBeenCalledTimes(2);
    const row = await prisma.hubspotConnection.findUniqueOrThrow({ where: { userId: user.id } });
    expect(row.token).not.toContain(TOKEN);
    expect(decryptSecret(row.token)).toBe(TOKEN);
    expect(JSON.stringify((await api('GET', '/hubspot')).body)).not.toContain(TOKEN);
  });

  it('is for admins only', async () => {
    const owner = await createTenant('hs-owner');
    const member = await createTenant('hs-member');
    await prisma.workspaceMember.create({
      data: { workspaceId: owner.user.id, userId: member.user.id, role: 'MEMBER' },
    });
    const asMember = await signedIn(origin, member.user.id, `; workspace=${owner.user.id}`);
    expect((await asMember('PUT', '/hubspot', { token: TOKEN })).status).toBe(403);
    expect((await asMember('POST', '/hubspot/sync', {})).status).toBe(403);
  });

  it('sends an interested lead as a contact, once per tag, through a PENDING row', async () => {
    const { user, lead, thread } = await connected();
    await prisma.hubspotConnection.create({
      data: { userId: user.id, token: encryptSecret(TOKEN) },
    });
    const api = await signedIn(origin, user.id);
    expect((await api('PATCH', `/threads/${thread.id}`, { tag: 'Interested' })).status).toBe(200);
    const row = await prisma.hubspotSync.findUniqueOrThrow({
      where: { userId_leadId: { userId: user.id, leadId: lead.id } },
    });
    expect(row.status).toBe('PENDING');
    expect(await taskQueue.getJob(`hubspot:${row.id}:${row.updatedAt.getTime()}`)).toBeTruthy();

    // A restart that lost Redis queues it again from the row.
    await redis.flushdb();
    expect(await recoverHubspot()).toBeGreaterThanOrEqual(1);
    expect(await taskQueue.getJob(`hubspot:${row.id}:${row.updatedAt.getTime()}`)).toBeTruthy();

    const hubspot = fakeOutside(() => json(200, { results: [{ id: '901' }] }));
    await runHubspotSync(row.id);
    const [url, init] = hubspot.mock.calls[0]!;
    expect(url).toBe(`${HUBSPOT_API}/crm/v3/objects/contacts/batch/upsert`);
    expect(JSON.parse(String(init.body))).toEqual({
      inputs: [
        {
          idProperty: 'email',
          id: lead.email,
          properties: { email: lead.email, firstname: lead.firstName, company: lead.company },
        },
      ],
    });
    expect(await prisma.hubspotSync.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'DONE',
      contactId: '901',
    });
    // Running the same task again sends nothing.
    await runHubspotSync(row.id);
    expect(hubspot).toHaveBeenCalledTimes(1);
  });

  it('marks data HubSpot refuses as failed, and retries when HubSpot is down', async () => {
    const { user, lead } = await connected();
    await prisma.hubspotConnection.create({
      data: { userId: user.id, token: encryptSecret(TOKEN) },
    });
    const row = await prisma.hubspotSync.create({ data: { userId: user.id, leadId: lead.id } });
    fakeOutside(() => json(503, { message: 'Down for a moment' }));
    await expect(runHubspotSync(row.id)).rejects.toThrow('Down for a moment');
    expect((await prisma.hubspotSync.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      'PENDING',
    );
    fakeOutside(() => json(400, { message: 'Property values were not valid' }));
    await runHubspotSync(row.id);
    expect(await prisma.hubspotSync.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: 'FAILED',
      error: 'Property values were not valid',
    });
    // Sync now queues it again.
    const api = await signedIn(origin, user.id);
    expect(await api('POST', '/hubspot/sync', { leadIds: [lead.id] })).toMatchObject({
      status: 202,
      body: { queued: 1 },
    });
  });
});
