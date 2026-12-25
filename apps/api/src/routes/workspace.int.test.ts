import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma, redis } from '../lib/infra.js';
import { isPrivateAddress, postJson } from '../lib/safeHttp.js';
import { openPixel, trackLinks } from '../lib/tracking.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { deliverWebhook, webhookQueue } from '../services/activity.js';
import { activateCampaign } from '../services/sequence.js';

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
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

const pathOf = (html: string) => /(?:src|href)="[^"]*(\/t\/[^"]+)"/.exec(html)![1]!;
const eventually = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 50; i += 1) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return false;
};

describe('tracking', () => {
  it('counts opens and clicks, identifies a visitor, and rejects forged links', async () => {
    const { user, campaign } = await createSequence(1);
    await activateCampaign(campaign.id);
    const email = await prisma.email.findFirstOrThrow({ where: { campaignId: campaign.id } });
    const call = await signedIn(origin, user.id);
    const site = (await call('POST', '/websites', { domain: 'https://Shop.example/' })).body;
    expect(site.domain).toBe('shop.example');

    const pixel = await fetch(`${origin}${pathOf(openPixel(email.id))}`);
    expect(pixel.headers.get('content-type')).toContain('image/gif');
    const link = trackLinks('<a href="https://www.shop.example/a?x=1&amp;y=2">Go</a>', email.id);
    const click = await fetch(`${origin}${pathOf(link)}`, { redirect: 'manual' });
    const target = new URL(click.headers.get('location')!);
    expect(target.searchParams.get('y')).toBe('2');
    expect(
      await eventually(async () => {
        const row = await prisma.email.findUniqueOrThrow({ where: { id: email.id } });
        return row.openCount === 1 && row.clickCount === 1;
      }),
    ).toBe(true);
    const forged = pathOf(link).replace(/.$/, (last) => (last === 'A' ? 'B' : 'A'));
    expect((await fetch(`${origin}${forged}`, { redirect: 'manual' })).status).toBe(404);

    const visit = (from: string) =>
      fetch(`${origin}/t/v/${site.id}`, {
        method: 'POST',
        headers: { origin: from, 'content-type': 'text/plain' },
        body: JSON.stringify({ v: 'visitor-1', p: '/a', l: target.searchParams.get('ri_lead') }),
      });
    expect((await visit('https://evil.example')).status).toBe(204);
    expect((await visit('null')).status).toBe(204);
    const broken = await fetch(`${origin}/t/v/${site.id}`, {
      method: 'POST',
      headers: { origin: 'https://www.shop.example', 'content-type': 'text/plain' },
      body: '{not json',
    });
    expect(broken.status).toBe(204);
    await visit('https://www.shop.example');
    const { items } = (await call('GET', `/websites/${site.id}/visitors`)).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ visits: 1, email: 'lead0@corp0.example' });
  });
});

describe('webhooks', () => {
  it('blocks private addresses', async () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:10.0.0.1']) {
      expect(isPrivateAddress(address)).toBe(true);
    }
    expect(isPrivateAddress('93.184.215.14')).toBe(false);
    const { user } = await createTenant('hook');
    const call = await signedIn(origin, user.id);
    const bad = { url: 'http://169.254.169.254/latest', events: ['email.sent'] };
    expect((await call('POST', '/webhooks', bad)).status).toBe(400);
    await expect(async () => postJson('http://127.0.0.1:1/', '{}', {})).rejects.toThrow('public');
    await expect(postJson('http://localhost:1/', '{}', {})).rejects.toThrow('public');
  });

  it('signs a delivery and records the answer', async () => {
    const received: Array<{ body: string; signature: string }> = [];
    const receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        received.push({ body, signature: String(req.headers['x-webhook-signature']) });
        res.statusCode = received.length === 1 ? 500 : 200;
        res.end();
      });
    }).listen(0, '127.0.0.1');
    await once(receiver, 'listening');
    const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/`;
    const { user } = await createTenant('hook2');
    const hook = await prisma.webhook.create({
      data: { userId: user.id, url, events: ['email.sent'], secret: encryptSecret('s3cret') },
    });
    const delivery = await prisma.webhookDelivery.create({
      data: { webhookId: hook.id, event: 'email.sent', payload: { event: 'email.sent' } },
    });
    const allowed = env.ALLOW_PRIVATE_HOSTS;
    env.ALLOW_PRIVATE_HOSTS = true;
    try {
      await expect(deliverWebhook(delivery.id)).rejects.toThrow('500');
      await deliverWebhook(delivery.id);
      await deliverWebhook(delivery.id);
    } finally {
      env.ALLOW_PRIVATE_HOSTS = allowed;
      receiver.close();
    }
    expect(received).toHaveLength(2);
    const [, timestamp, signature] = /^t=(\d+),v1=(\w+)$/.exec(received[1]!.signature)!;
    const expected = createHmac('sha256', 's3cret')
      .update(`${timestamp}.${received[1]!.body}`)
      .digest('hex');
    expect(signature).toBe(expected);
    expect(await prisma.webhookDelivery.findUnique({ where: { id: delivery.id } })).toMatchObject({
      status: 'DELIVERED',
      attempts: 2,
      responseCode: 200,
    });
  });
});

describe('workspaces', () => {
  it('separates data and refuses a workspace of another person', async () => {
    const me = await createTenant('owner');
    const stranger = await createTenant('stranger');
    const call = await signedIn(origin, me.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Agency' })).body;
    await call('POST', '/lead-lists', { name: 'Private' });

    const inside = await signedIn(origin, me.user.id, `; workspace=${space.id}`);
    expect((await inside('GET', '/lead-lists')).body.items).toHaveLength(0);
    await inside('POST', '/lead-lists', { name: 'Agency list' });

    const outsider = await signedIn(origin, stranger.user.id, `; workspace=${space.id}`);
    expect((await outsider('GET', '/lead-lists')).body.items).toHaveLength(0);
    expect((await outsider('PATCH', `/workspaces/${space.id}`, { name: 'X' })).status).toBe(404);

    const member = { email: stranger.user.email };
    expect((await call('POST', `/workspaces/${space.id}/members`, member)).status).toBe(201);
    expect((await outsider('GET', '/lead-lists')).body.items).toHaveLength(1);
  });

  it('saves settings, and keeps the fields that are not sent', async () => {
    const { user } = await createTenant('settings');
    const call = await signedIn(origin, user.id);
    await call('PATCH', '/account', { settings: { opportunityValue: 500 } });
    await call('PATCH', '/account', { name: 'New Name', settings: { theme: 'light' } });
    expect((await call('GET', '/account')).body).toMatchObject({
      name: 'New Name',
      settings: { opportunityValue: 500, theme: 'light' },
    });
  });
});

describe('screens', () => {
  it('counts an opportunity only for a positive tag', async () => {
    const { user, sender, campaign } = await createSequence(1);
    const call = await signedIn(origin, user.id);
    const where = { campaignId: campaign.id };
    const lead = await prisma.campaignLead.findFirstOrThrow({ where });
    const thread = await prisma.thread.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        campaignLeadId: lead.id,
        contactEmail: 'lead0@corp0.example',
        lastDirection: 'INBOUND',
        lastMessageAt: new Date(),
      },
    });
    const counted: boolean[] = [];
    for (const tag of ['Interested', 'Not Interested', 'Meeting Booked', 'Lead']) {
      expect((await call('PATCH', `/threads/${thread.id}`, { tag })).status).toBe(200);
      counted.push((await prisma.campaignLead.findFirstOrThrow({ where })).opportunity);
    }
    expect(counted).toEqual([true, false, true, false]);
  });

  it('serves the Onebox, blocklist, library, analytics and placement routes', async () => {
    const { user, sender, campaign } = await createSequence(1);
    const call = await signedIn(origin, user.id);
    const thread = await prisma.thread.create({
      data: {
        userId: user.id,
        senderId: sender.id,
        contactEmail: 'lead0@corp0.example',
        lastDirection: 'INBOUND',
        lastMessageAt: new Date(),
      },
    });
    expect((await call('GET', '/threads?folder=unread')).body.total).toBe(1);
    await call('PATCH', `/threads/${thread.id}`, { unread: false, done: true });
    expect((await call('GET', '/threads/counts')).body).toMatchObject({ unread: 0, done: 1 });
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const reply = { body: '<p>Later</p>', sendAt: later, idempotencyKey: 'key-12345' };
    const queued = await call('POST', `/threads/${thread.id}/reply`, reply);
    expect(queued.status).toBe(202);
    expect((await call('GET', `/threads/${thread.id}`)).body.timeline).toHaveLength(1);
    const target = `/threads/${thread.id}/replies/${queued.body.emailId}`;
    expect((await call('DELETE', target)).status).toBe(204);

    const block = { entries: ['bad.example', 'a@b.example', '???'] };
    expect((await call('POST', '/blocklist', block)).body).toEqual({ added: 2, invalid: 1 });
    expect((await call('GET', '/blocklist')).body.items).toHaveLength(2);
    const template = { name: 'T', body: '<p>Hi</p><script>x</script>' };
    expect((await call('POST', '/templates', template)).body.body).toBe('<p>Hi</p>');

    await activateCampaign(campaign.id);
    await prisma.email.updateMany({
      where: { campaignId: campaign.id },
      data: { status: 'SENT', sentAt: new Date(), openedAt: new Date() },
    });
    const report = (await call('GET', '/analytics?timezone=Asia/Kolkata')).body;
    expect(report.totals).toMatchObject({ sent: 1, opened: 1, contacted: 1 });
    expect(report.series).toHaveLength(1);
    expect((await call('GET', '/senders')).body.items[0]).toMatchObject({ sentToday: 1 });

    const seed = await prisma.sender.create({
      data: { userId: user.id, email: 'seed@example.com', imapHost: 'imap.example.com' },
    });
    const test = { name: 'P', subject: 'S', body: 'B', senderIds: [sender.id], seedIds: [seed.id] };
    expect((await call('POST', '/placement-tests', test)).body.emails).toBe(1);
    expect((await call('GET', '/placement-tests')).body.items[0].results[0].folder).toBe('PENDING');
    expect((await call('GET', '/campaigns')).body.items).toHaveLength(1);
    expect((await call('POST', '/ai/sequence', { offer: 'A long enough offer' })).status).toBe(503);
  });

  it('keeps one default signature', async () => {
    const { user } = await createTenant();
    const call = await signedIn(origin, user.id);
    const add = (name: string) =>
      call('POST', '/signatures', { name, body: '<p>Hi</p>', isDefault: true });
    await add('First');
    const second = await add('Second');
    const { items } = (await call('GET', '/signatures')).body;
    expect(second.status).toBe(201);
    expect(
      items
        .filter((item: { isDefault: boolean }) => item.isDefault)
        .map((item: { name: string }) => item.name),
    ).toEqual(['Second']);
  });
});

/** Every non-read route of the real app, as "METHOD /api/path" with :params filled in. */
function writeRoutes(): { method: string; path: string }[] {
  type Layer = {
    route?: { path: string; methods: Record<string, boolean> };
    name?: string;
    regexp?: RegExp;
    handle?: { stack?: Layer[] };
  };
  const found: { method: string; path: string }[] = [];
  const mountOf = (layer: Layer) =>
    (layer.regexp?.source ?? '')
      .replace(/^\^/, '')
      .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
      .replace(/\\\//g, '/');
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          if (['get', 'head', 'options', '_all'].includes(method)) continue;
          found.push({ method: method.toUpperCase(), path: `${prefix}${layer.route.path}` });
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        walk(layer.handle.stack, `${prefix}${mountOf(layer)}`);
      }
    }
  };
  walk((createApp() as unknown as { _router: { stack: Layer[] } })._router.stack, '');
  const fake = 'ckv3k2v0f0000abcdefghijkl';
  return found
    .filter((route) => route.path.startsWith('/api/'))
    .map((route) => ({ ...route, path: route.path.replace(/:[a-zA-Z]+/g, fake) }));
}

describe('roles', () => {
  it('gives a viewer 403 on every write route, and still lets them read', async () => {
    const owner = await createTenant('role-owner');
    const viewer = await createTenant('role-viewer');
    const call = await signedIn(origin, owner.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Shared' })).body;
    const added = await call('POST', `/workspaces/${space.id}/members`, {
      email: viewer.user.email,
      role: 'VIEWER',
    });
    expect(added.status).toBe(201);

    const asViewer = await signedIn(origin, viewer.user.id, `; workspace=${space.id}`);
    expect((await asViewer('GET', '/campaigns')).status).toBe(200);

    // Routes that check the role inside, or only touch the person's own view.
    const selfChecked = /^\/api\/(workspaces|account|notifications\/read|push)/;
    const routes = writeRoutes().filter((route) => !selfChecked.test(route.path));
    expect(routes.length).toBeGreaterThan(30);
    const allowed: string[] = [];
    for (const route of routes) {
      const result = await asViewer(route.method, route.path.slice('/api'.length), {});
      if (result.status !== 403) allowed.push(`${route.method} ${route.path} -> ${result.status}`);
    }
    expect(allowed).toEqual([]);

    // The routes that check the role themselves refuse the viewer too.
    expect(
      (await asViewer('POST', `/workspaces/${space.id}/members`, { email: 'x@y.z' })).status,
    ).toBe(403);
    expect((await asViewer('PATCH', '/account', { settings: { cc: [] } })).status).toBe(403);
    expect((await asViewer('PATCH', '/account', { settings: { theme: 'light' } })).status).toBe(
      200,
    );
    expect((await asViewer('POST', `/workspaces/${space.id}/switch`)).status).toBe(200);
  });

  it('lets an admin manage members but not rename, and a member leave', async () => {
    const owner = await createTenant('r-owner');
    const admin = await createTenant('r-admin');
    const member = await createTenant('r-member');
    const call = await signedIn(origin, owner.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Team' })).body;
    await call('POST', `/workspaces/${space.id}/members`, {
      email: admin.user.email,
      role: 'ADMIN',
    });

    const asAdmin = await signedIn(origin, admin.user.id, `; workspace=${space.id}`);
    const add = await asAdmin('POST', `/workspaces/${space.id}/members`, {
      email: member.user.email,
    });
    expect(add.body.role).toBe('MEMBER');
    expect((await asAdmin('PATCH', `/workspaces/${space.id}`, { name: 'Mine' })).status).toBe(404);
    expect((await asAdmin('POST', '/api-keys', { name: 'ci' })).status).toBe(201);

    const asMember = await signedIn(origin, member.user.id, `; workspace=${space.id}`);
    expect((await asMember('POST', '/api-keys', { name: 'x' })).status).toBe(403);
    expect((await asMember('POST', '/lead-lists', { name: 'Ok' })).status).toBe(201);
    expect(
      (
        await asMember('PATCH', `/workspaces/${space.id}/members/${admin.user.id}`, {
          role: 'VIEWER',
        })
      ).status,
    ).toBe(403);
    expect(
      (await asMember('DELETE', `/workspaces/${space.id}/members/${member.user.id}`)).status,
    ).toBe(204);
    expect((await asMember('GET', '/lead-lists')).body.items).toHaveLength(0);

    // The audit log names who did each change; only owner and admins may read it.
    const log = await asAdmin('GET', '/audit-log');
    expect(log.status).toBe(200);
    const actions = log.body.items.map((row: { action: string }) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining(['member.added', 'member.removed', 'api_key.created']),
    );
    const removed = log.body.items.find(
      (row: { action: string }) => row.action === 'member.removed',
    );
    expect(removed.actor.id).toBe(member.user.id);
  });

  it('stops the keys of a viewer from writing', async () => {
    const owner = await createTenant('k-owner');
    const viewer = await createTenant('k-viewer');
    const call = await signedIn(origin, owner.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Keys' })).body;
    await call('POST', `/workspaces/${space.id}/members`, {
      email: viewer.user.email,
      role: 'ADMIN',
    });
    const asAdmin = await signedIn(origin, viewer.user.id, `; workspace=${space.id}`);
    const { key } = (await asAdmin('POST', '/api-keys', { name: 'bot' })).body;
    await call('PATCH', `/workspaces/${space.id}/members/${viewer.user.id}`, { role: 'VIEWER' });

    const viaKey = (method: string, path: string, body?: unknown) =>
      fetch(`${origin}/api${path}`, {
        method,
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    expect((await viaKey('GET', '/leads')).status).toBe(200);
    expect((await viaKey('POST', '/blocklist', { domain: 'x.example' })).status).toBe(403);
  });
});
