import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTenant } from '../../test/fixtures.js';
import { createApp } from '../app.js';
import { issueSession } from '../lib/auth.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from '../services/activity.js';

let server: Server;
let base: string;

beforeAll(async () => {
  await redis.flushdb();
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

async function client(userId: string) {
  const cookie = `session=${await issueSession(userId)}`;
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
}

it('takes a campaign from draft to resume over HTTP, and hides it from other users', async () => {
  const { user, sender } = await createTenant('http');
  const other = await createTenant('intruder');
  const call = await client(user.id);
  const intruder = await client(other.user.id);

  const { body: created } = await call('POST', '/campaigns', { name: 'Launch' });
  const path = `/campaigns/${created.id}`;
  const early = await call('POST', `${path}/launch`);
  expect(early.status).toBe(422);

  const steps = [
    { waitDays: 0, variants: [{ subject: 'Hi {{firstName|there}}', body: '<p>One</p>' }] },
    { waitDays: 3, variants: [{ subject: '', body: '<p>Two</p>' }] },
  ];
  expect((await call('PUT', `${path}/steps`, { steps })).status).toBe(200);
  const schedule = { timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59' };
  expect((await call('PATCH', path, { senderIds: [sender.id], schedule })).status).toBe(200);
  const list = await call('POST', '/lead-lists', { name: 'List A' });
  const rows = [
    { email: 'a@one.example', firstName: 'Ann' },
    { email: 'b@two.example' },
    { email: 'x' },
  ];
  const imported = await call('POST', '/leads/import', { rows, listId: list.body.id });
  expect(imported.body).toMatchObject({ created: 2, skipped: 1 });
  expect((await call('GET', '/leads?name=ann')).body.total).toBe(1);
  expect((await call('POST', `${path}/leads`, { listId: list.body.id })).body.added).toBe(2);

  for (const [method, target] of [
    ['GET', path],
    ['PATCH', path],
    ['POST', `${path}/launch`],
    ['POST', `${path}/pause`],
    ['GET', `${path}/leads`],
    ['DELETE', path],
  ] as const) {
    expect((await intruder(method, target, method === 'GET' ? undefined : {})).status).toBe(404);
  }
  const stolen = await intruder('PATCH', `/leads/${imported.body.leadIds[0]}`, { company: 'X' });
  expect(stolen.status).toBe(404);

  expect((await call('POST', `${path}/launch`)).status).toBe(200);
  const subjects = await prisma.email.findMany({
    where: { campaignId: created.id },
    orderBy: { recipient: 'asc' },
  });
  expect(subjects.map((row) => row.subject)).toEqual(['Hi Ann', 'Hi there']);
  expect((await call('PUT', `${path}/steps`, { steps })).status).toBe(409);
  expect((await call('DELETE', path)).status).toBe(409);

  expect((await call('POST', `${path}/pause`)).status).toBe(200);
  const detail = (await call('GET', path)).body;
  const edited = detail.steps.map((step: { waitDays: number; variants: object[] }) => ({
    waitDays: step.waitDays,
    variants: step.variants.map((variant) => ({ ...variant, body: '<p>New</p>' })),
  }));
  expect((await call('PUT', `${path}/steps`, { steps: edited })).status).toBe(200);
  expect((await call('POST', `${path}/resume`)).body.status).toBe('ACTIVE');
  const after = await prisma.email.findMany({ where: { campaignId: created.id } });
  expect(after).toHaveLength(2);
  expect(after.every((row) => row.body === '<p>New</p>')).toBe(true);
  expect(after.map((row) => row.variantId)).toEqual(Array(2).fill(detail.steps[0].variants[0].id));

  const { items } = (await call('GET', '/campaigns?status=ACTIVE')).body;
  expect(items[0]).toMatchObject({ id: created.id, stats: { leads: 2, sent: 0 } });
  expect((await call('POST', `${path}/duplicate`)).body.status).toBe('DRAFT');
});

it('tries a skipped lead again once its missing value is added', async () => {
  const { user, sender } = await createTenant('retry');
  const call = await client(user.id);
  const { body: created } = await call('POST', '/campaigns', { name: 'Retry' });
  const path = `/campaigns/${created.id}`;
  const steps = [{ waitDays: 0, variants: [{ subject: 'Hi {{firstName}}', body: '<p>One</p>' }] }];
  await call('PUT', `${path}/steps`, { steps });
  const schedule = { timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59' };
  await call('PATCH', path, { senderIds: [sender.id], schedule });
  const rows = [{ email: 'c@one.example', firstName: 'Cy' }, { email: 'd@two.example' }];
  await call('POST', `${path}/leads`, { rows });
  expect((await call('POST', `${path}/launch`)).status).toBe(200);
  const stored = () =>
    prisma.campaignLead.findMany({
      where: { campaignId: created.id },
      orderBy: { lead: { email: 'asc' } },
    });
  const [sent, skipped] = await stored();
  expect(skipped).toMatchObject({ status: 'STOPPED', stopReason: expect.any(String) });

  // Adding the same lead again changes nothing, and now says so.
  const again = await call('POST', `${path}/leads`, {
    rows: [{ email: 'd@two.example', firstName: 'Dee' }],
  });
  expect(again.body).toMatchObject({ added: 0, alreadyThere: 1 });

  // A lead that already has an email is never planned a second time.
  const ids = [sent!.id, skipped!.id];
  const retried = await call('POST', `${path}/leads/retry`, { ids });
  expect(retried.body).toEqual({ retried: 1, stillSkipped: 0 });
  expect((await stored())[1]).toMatchObject({ status: 'ACTIVE', stopReason: null });
  const emails = await prisma.email.findMany({
    where: { campaignId: created.id },
    orderBy: { recipient: 'asc' },
  });
  expect(emails.map((row) => row.subject)).toEqual(['Hi Cy', 'Hi Dee']);
});

it('reopens a finished campaign when a skipped lead is tried again', async () => {
  const { user, sender } = await createTenant('reopen');
  const call = await client(user.id);
  const { body: created } = await call('POST', '/campaigns', { name: 'Reopen' });
  const path = `/campaigns/${created.id}`;
  const steps = [{ waitDays: 0, variants: [{ subject: 'Hi {{firstName}}', body: '<p>One</p>' }] }];
  await call('PUT', `${path}/steps`, { steps });
  await call('PATCH', path, { senderIds: [sender.id] });
  await call('POST', `${path}/leads`, { rows: [{ email: 'e@one.example' }] });
  const lead = await prisma.campaignLead.findFirstOrThrow({ where: { campaignId: created.id } });
  await prisma.campaign.update({ where: { id: created.id }, data: { status: 'COMPLETED' } });
  await prisma.campaignLead.update({ where: { id: lead.id }, data: { status: 'STOPPED' } });
  await prisma.lead.update({ where: { id: lead.leadId }, data: { firstName: 'Eve' } });

  const retried = await call('POST', `${path}/leads/retry`, { ids: [lead.id] });
  expect(retried.body).toEqual({ retried: 1, stillSkipped: 0 });
  expect((await call('GET', path)).body.status).toBe('ACTIVE');
  expect(await prisma.email.count({ where: { campaignId: created.id } })).toBe(1);
});

it("starts a new campaign in the browser's time zone until the workspace chooses one", async () => {
  const { user } = await createTenant('zone');
  const call = await client(user.id);
  const zoneOf = async (body: object) => {
    const { body: created } = await call('POST', '/campaigns', { name: 'Zone', ...body });
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: created.id } });
    return (row.schedule as { timezone: string }).timezone;
  };
  expect(await zoneOf({ timezone: 'Asia/Kolkata' })).toBe('Asia/Kolkata');
  expect(await zoneOf({})).toBe('UTC');
  await prisma.user.update({
    where: { id: user.id },
    data: { settings: { timezone: 'Europe/Paris' } },
  });
  expect(await zoneOf({ timezone: 'Asia/Kolkata' })).toBe('Europe/Paris');
});

it('answers 404 for an ID that cannot exist', async () => {
  const { user } = await createTenant('bad-id');
  const call = await client(user.id);
  for (const path of ['/campaigns/nope', '/emails/nope']) {
    expect((await call('GET', path)).status).toBe(404);
  }
});

it("lists a campaign email with the lead's own words, not the template", async () => {
  const { user, sender } = await createTenant('preview');
  const call = await client(user.id);
  const { body: created } = await call('POST', '/campaigns', { name: 'Preview' });
  const path = `/campaigns/${created.id}`;
  const steps = [
    { waitDays: 0, variants: [{ subject: 'Hi', body: '<p>Hello {{firstName|there}}</p>' }] },
  ];
  await call('PUT', `${path}/steps`, { steps });
  await call('PATCH', path, { senderIds: [sender.id] });
  await call('POST', `${path}/leads`, { rows: [{ email: 'p@one.example', firstName: 'Pia' }] });
  expect((await call('POST', `${path}/launch`)).status).toBe(200);
  const { body } = await call('GET', '/emails?status=SCHEDULED');
  expect(body.items[0].preview).toBe('Hello Pia');
});

it('refuses a template without text', async () => {
  const { user } = await createTenant('template');
  const call = await client(user.id);
  expect((await call('POST', '/templates', { name: 'A', body: '<p><br></p>' })).status).toBe(400);
  expect((await call('POST', '/templates', { name: 'A', body: '<p>Hi</p>' })).status).toBe(201);
});
