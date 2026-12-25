import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCampaign, createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { env } from '../config/env.js';
import { issueSession } from '../lib/auth.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma, redis } from '../lib/infra.js';
import { signToken } from '../lib/tracking.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { notify, webhookQueue } from './activity.js';
import { alertKnownVisitor } from './notifications.js';
import { pushToWorkspace } from './push.js';

/** No test reaches a real push service. */
const push = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('web-push', async (importOriginal) => {
  const real = await importOriginal<typeof import('web-push')>();
  return { ...real, sendNotification: push.send };
});

let server: Server;
let origin: string;
beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
  push.send.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(env, {
    VAPID_PUBLIC_KEY: undefined,
    VAPID_PRIVATE_KEY: undefined,
    VAPID_SUBJECT: undefined,
  });
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

const HOUR = 3_600_000;
const turnPushOn = () =>
  Object.assign(env, {
    VAPID_PUBLIC_KEY: 'BPublicKeyForTests',
    VAPID_PRIVATE_KEY: 'private-key-for-tests',
    VAPID_SUBJECT: 'mailto:ops@example.com',
  });

/** Raw GET, for CSV answers. */
async function getText(userId: string, path: string) {
  const response = await fetch(`${origin}/api${path}`, {
    headers: { cookie: `session=${await issueSession(userId)}` },
  });
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    text: await response.text(),
  };
}

/** A sequence with two leads emailed an hour ago; the first answered and is an opportunity. */
async function measured() {
  const tenant = await createSequence(2);
  await prisma.campaign.update({
    where: { id: tenant.campaign.id },
    data: { name: '=HYPERLINK("x")' },
  });
  const links = await prisma.campaignLead.findMany({
    where: { campaignId: tenant.campaign.id },
    include: { lead: true },
    orderBy: { lead: { email: 'asc' } },
  });
  const sentAt = new Date(Date.now() - HOUR);
  for (const [index, link] of links.entries()) {
    await prisma.email.create({
      data: {
        userId: tenant.user.id,
        senderId: tenant.sender.id,
        campaignId: tenant.campaign.id,
        recipient: link.lead.email,
        subject: 'Hi',
        scheduledAt: sentAt,
        sentAt,
        status: 'SENT',
        idempotencyKey: randomUUID(),
        repliedAt: index === 0 ? new Date() : null,
      },
    });
  }
  await prisma.campaignLead.update({
    where: { id: links[0]!.id },
    data: { opportunity: true, repliedAt: new Date() },
  });
  const thread = await prisma.thread.create({
    data: {
      userId: tenant.user.id,
      campaignId: tenant.campaign.id,
      contactEmail: links[0]!.lead.email,
      tag: 'meeting booked',
      lastDirection: 'INBOUND',
      lastMessageAt: new Date(),
    },
  });
  await prisma.deal.createMany({
    data: [
      {
        userId: tenant.user.id,
        threadId: thread.id,
        name: 'Won now',
        stage: 'Interested',
        status: 'WON',
        closedAt: new Date(),
      },
      {
        userId: tenant.user.id,
        name: 'Won long ago',
        stage: 'Interested',
        status: 'WON',
        closedAt: new Date(Date.now() - 60 * 24 * HOUR),
      },
    ],
  });
  return tenant;
}

describe('funnel, export and compare (S10)', () => {
  it('counts each funnel step from stored rows in the range only', async () => {
    const { user, campaign } = await measured();
    const api = await signedIn(origin, user.id);
    const all = await api('GET', '/analytics');
    expect(all.status).toBe(200);
    expect(all.body.funnel).toEqual({ contacted: 2, replied: 1, positive: 1, meeting: 1, won: 1 });

    const one = await api('GET', `/analytics?campaignId=${campaign.id}`);
    expect(one.body.funnel).toEqual(all.body.funnel);

    // A range before anything happened counts nothing.
    const before = new Date(Date.now() - 10 * 24 * HOUR).toISOString();
    const earlier = new Date(Date.now() - 9 * 24 * HOUR).toISOString();
    const empty = await api('GET', `/analytics?from=${before}&to=${earlier}`);
    expect(empty.body.funnel).toEqual({
      contacted: 0,
      replied: 0,
      positive: 0,
      meeting: 0,
      won: 0,
    });
  });

  it('downloads CSV per campaign with formula cells made harmless, and per day', async () => {
    const { user } = await measured();
    const campaigns = await getText(user.id, '/analytics/export?kind=campaigns');
    expect(campaigns.status).toBe(200);
    expect(campaigns.type).toContain('text/csv');
    const [header, row] = campaigns.text.trim().split('\n');
    expect(header).toBe('campaign,status,sent,contacted,opened,clicked,replied,bounced');
    expect(row).toBe(`"'=HYPERLINK(""x"")",DRAFT,2,2,0,0,1,0`);

    const days = await getText(user.id, '/analytics/export?kind=days');
    const lines = days.text.trim().split('\n');
    expect(lines[0]).toBe('day,sent,opened,clicked,replied');
    expect(lines.slice(1).reduce((sum, line) => sum + Number(line.split(',')[1]), 0)).toBe(2);

    const bad = await getText(user.id, '/analytics/export?kind=everything');
    expect(bad.status).toBe(400);
  });

  it('compares own campaigns only, two to five at a time', async () => {
    const { user, campaign } = await measured();
    const tenant = {
      user,
      sender: await prisma.sender.findFirstOrThrow({ where: { userId: user.id } }),
    };
    const quick = await createCampaign(tenant, 1);
    const stranger = await createTenant('stranger');
    const theirs = await createCampaign(stranger, 1);
    const api = await signedIn(origin, user.id);

    const ok = await api('GET', `/analytics/compare?ids=${campaign.id},${quick.campaign.id}`);
    expect(ok.status).toBe(200);
    expect(ok.body.items.map((item: { id: string }) => item.id)).toEqual([
      campaign.id,
      quick.campaign.id,
    ]);
    expect(ok.body.items[0].stats).toMatchObject({ sent: 2, replied: 1, opportunities: 1 });

    expect((await api('GET', `/analytics/compare?ids=${campaign.id}`)).status).toBe(400);
    expect(
      (await api('GET', `/analytics/compare?ids=${campaign.id},${theirs.campaign.id}`)).status,
    ).toBe(404);
  });
});

describe('web push (I32)', () => {
  const device = (name: string) => ({
    endpoint: `https://push.example/${name}`,
    keys: { p256dh: 'p256dh-key-value', auth: 'auth-secret' },
  });

  it('is off without VAPID keys', async () => {
    const { user } = await createTenant('push-off');
    const api = await signedIn(origin, user.id);
    expect((await api('GET', '/push')).body).toMatchObject({ enabled: false, publicKey: null });
    expect((await api('POST', '/push', device('off'))).status).toBe(409);
  });

  it('lets a viewer turn it on for their browser, and pushes each notification', async () => {
    turnPushOn();
    const { user: workspace } = await createTenant('push-ws');
    const { user: viewer } = await createTenant('push-viewer');
    await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: viewer.id, role: 'VIEWER' },
    });
    const api = await signedIn(origin, viewer.id, `; workspace=${workspace.id}`);

    expect((await api('POST', '/push', device('viewer'))).status).toBe(201);
    expect((await api('POST', '/push', device('viewer'))).status).toBe(201);
    const status = await api(
      'GET',
      `/push?endpoint=${encodeURIComponent(device('viewer').endpoint)}`,
    );
    expect(status.body).toEqual({
      enabled: true,
      publicKey: 'BPublicKeyForTests',
      subscribed: true,
    });
    expect(await prisma.pushSubscription.count({ where: { workspaceId: workspace.id } })).toBe(1);

    push.send.mockResolvedValue({ statusCode: 201 });
    await notify(workspace.id, {
      type: 'reply',
      title: 'Dana replied',
      body: 'Sounds good',
      href: '/onebox',
    });
    await vi.waitFor(() => expect(push.send).toHaveBeenCalledTimes(1));
    const [target, payload, options] = push.send.mock.calls[0]!;
    expect(target).toEqual(device('viewer'));
    expect(JSON.parse(payload)).toEqual({
      title: 'Dana replied',
      body: 'Sounds good',
      href: '/onebox',
    });
    expect(options.vapidDetails.subject).toBe('mailto:ops@example.com');

    expect((await api('DELETE', '/push', { endpoint: device('viewer').endpoint })).status).toBe(
      204,
    );
    expect(await prisma.pushSubscription.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });

  it('drops browsers the push service forgot and people who left the workspace', async () => {
    turnPushOn();
    const { user: workspace } = await createTenant('push-clean');
    const { user: left } = await createTenant('push-left');
    await prisma.pushSubscription.createMany({
      data: [
        {
          workspaceId: workspace.id,
          accountId: workspace.id,
          endpoint: 'https://push.example/kept',
          p256dh: 'k',
          auth: 'a',
        },
        {
          workspaceId: workspace.id,
          accountId: workspace.id,
          endpoint: 'https://push.example/gone',
          p256dh: 'k',
          auth: 'a',
        },
        {
          workspaceId: workspace.id,
          accountId: left.id,
          endpoint: 'https://push.example/left',
          p256dh: 'k',
          auth: 'a',
        },
      ],
    });
    const { WebPushError } = await import('web-push');
    push.send.mockImplementation(async (target: { endpoint: string }) => {
      if (target.endpoint.endsWith('/gone')) {
        throw new WebPushError('Gone', 410, {}, '', target.endpoint);
      }
      return { statusCode: 201 };
    });
    await pushToWorkspace(workspace.id, { title: 'Hello' });
    expect(push.send).toHaveBeenCalledTimes(2);
    const left_ = await prisma.pushSubscription.findMany({ where: { workspaceId: workspace.id } });
    expect(left_.map((row) => row.endpoint)).toEqual(['https://push.example/kept']);
  });
});

describe('Slack alert for known website visitors (L28)', () => {
  const WEBHOOK = 'https://hooks.slack.test/services/T1/B1/visitor';

  async function site(slackAlerts: boolean) {
    const { user } = await createTenant('visits');
    const website = await prisma.website.create({
      data: { userId: user.id, domain: 'acme.example', slackAlerts },
    });
    await prisma.slackConnection.create({
      data: { userId: user.id, teamId: 'T1', webhookUrl: encryptSecret(WEBHOOK) },
    });
    const lead = await prisma.lead.create({
      data: {
        userId: user.id,
        email: 'dana@lead.example',
        firstName: 'Dana',
        lastName: '<Ruiz>',
        company: 'Lead Co',
      },
    });
    return { user, website, lead };
  }
  const beacon = (siteId: string, leadId: string, path = '/pricing') =>
    fetch(`${origin}/t/v/${siteId}`, {
      method: 'POST',
      headers: { origin: 'https://www.acme.example', 'content-type': 'text/plain' },
      body: JSON.stringify({ v: 'visitor-123456', p: path, l: signToken({ l: leadId }) }),
    });

  it('posts once per lead and site within VISITOR_ALERT_HOURS, with escaped text', async () => {
    const { website, lead } = await site(true);
    const slack = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', slack);
    const visit = {
      userId: website.userId,
      siteId: website.id,
      domain: website.domain,
      path: '/pricing',
      lead,
    };
    await Promise.all([
      alertKnownVisitor(visit),
      alertKnownVisitor(visit),
      alertKnownVisitor(visit),
    ]);
    expect(slack).toHaveBeenCalledTimes(1);
    const [url, init] = slack.mock.calls[0]!;
    expect(url).toBe(WEBHOOK);
    expect(JSON.parse(init.body).text).toBe(
      ':eyes: Dana &lt;Ruiz&gt; (dana@lead.example, Lead Co) is on acme.example/pricing',
    );
    expect(
      await redis.ttl(`ri:visitor-alert:{${website.userId}}:${website.id}:${lead.id}`),
    ).toBeGreaterThan(env.VISITOR_ALERT_HOURS * 3600 - 10);
  });

  it('alerts from a visit only when the site has alerts on', async () => {
    const on = await site(true);
    const off = await site(false);
    const realFetch = fetch;
    const slack = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      String(url).startsWith('https://hooks.slack.test') ? slack(url, init) : realFetch(url, init),
    );
    expect((await beacon(off.website.id, off.lead.id)).status).toBe(204);
    expect((await beacon(on.website.id, on.lead.id)).status).toBe(204);
    await vi.waitFor(() => expect(slack).toHaveBeenCalledTimes(1));
    expect(
      await prisma.visit.count({ where: { websiteId: { in: [on.website.id, off.website.id] } } }),
    ).toBe(2);
  });

  it('turns alerts on per site, for members and up', async () => {
    const { user, website } = await site(false);
    const api = await signedIn(origin, user.id);
    expect((await api('PATCH', `/websites/${website.id}`, { slackAlerts: true })).status).toBe(200);
    expect(
      (await prisma.website.findUniqueOrThrow({ where: { id: website.id } })).slackAlerts,
    ).toBe(true);
    const stranger = await createTenant('visits-stranger');
    const theirs = await signedIn(origin, stranger.user.id);
    expect((await theirs('PATCH', `/websites/${website.id}`, { slackAlerts: false })).status).toBe(
      404,
    );
  });
});
