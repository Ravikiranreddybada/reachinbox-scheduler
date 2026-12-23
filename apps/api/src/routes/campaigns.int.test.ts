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
