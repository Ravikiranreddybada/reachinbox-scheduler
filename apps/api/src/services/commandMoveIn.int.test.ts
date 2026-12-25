import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSequence, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { taskQueue } from '../queues/taskQueue.js';
import { webhookQueue } from './activity.js';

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

describe('command centre (#01)', () => {
  it('plans without running, then runs only after approval, once', async () => {
    const { user, campaign, sender } = await createSequence(1);
    await prisma.campaign.update({ where: { id: campaign.id }, data: { status: 'ACTIVE' } });
    const call = await signedIn(origin, user.id);

    const made = await call('POST', '/commands', {
      request: `Pause every campaign sending from ${sender.email.slice(0, 7)}`,
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ status: 'DRAFT', planner: 'rules', mine: true });
    expect(made.body.steps).toEqual([
      expect.objectContaining({ action: 'pause_campaign', input: { campaignId: campaign.id } }),
    ]);
    // A plan changes nothing.
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe(
      'ACTIVE',
    );

    // Two approvals at once: one runs the plan, the other is refused.
    const [first, second] = await Promise.all([
      call('POST', `/commands/${made.body.id}/approve`),
      call('POST', `/commands/${made.body.id}/approve`),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const done = [first, second].find((r) => r.status === 200)!.body;
    expect(done).toMatchObject({ status: 'DONE' });
    expect(done.results).toEqual([expect.objectContaining({ status: 200, ok: true })]);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe(
      'PAUSED',
    );
    // The steps ran through the API, so the audit log has the pause.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(
      await prisma.auditLog.count({
        where: { workspaceId: user.id, action: { startsWith: 'campaign' } },
      }),
    ).toBeGreaterThan(0);
  });

  it('stops at the first failing step and says which', async () => {
    const { user, campaign } = await createSequence(1);
    const call = await signedIn(origin, user.id);
    const plan = await prisma.commandPlan.create({
      data: {
        workspaceId: user.id,
        accountId: user.id,
        request: 'by hand',
        planner: 'rules',
        steps: [
          {
            action: 'pause_campaign',
            title: 'Pause',
            input: { campaignId: 'c' + 'x'.repeat(24) },
            sends: false,
          },
          {
            action: 'pause_campaign',
            title: 'Pause',
            input: { campaignId: campaign.id },
            sends: false,
          },
        ],
      },
    });
    const ran = await call('POST', `/commands/${plan.id}/approve`);
    expect(ran.body.status).toBe('FAILED');
    expect(ran.body.results).toHaveLength(1);
    expect(ran.body.results[0]).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses what the person’s role does not allow, and a plan that does nothing', async () => {
    const owner = await createTenant('cmd-owner');
    const viewer = await createTenant('cmd-viewer');
    const call = await signedIn(origin, owner.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Shared' })).body;
    await call('POST', `/workspaces/${space.id}/members`, {
      email: viewer.user.email,
      role: 'VIEWER',
    });
    const asViewer = await signedIn(origin, viewer.user.id, `; workspace=${space.id}`);
    expect((await asViewer('POST', '/commands', { request: 'Block acme.com' })).status).toBe(403);

    const empty = await call('POST', '/commands', { request: 'Pause every campaign' });
    expect(empty.body).toMatchObject({ status: 'CANCELLED', steps: [] });
    expect((await call('POST', `/commands/${empty.body.id}/approve`)).status).toBe(409);

    const noPlan = await call('POST', '/commands', { request: 'what is the weather' });
    expect(noPlan).toMatchObject({ status: 422, body: { code: 'NO_PLAN' } });
  });

  it('lets only the person who made the plan approve it, and a cancelled plan never runs', async () => {
    const owner = await createTenant('cmd-maker');
    const admin = await createTenant('cmd-admin');
    const call = await signedIn(origin, owner.user.id);
    const space = (await call('POST', '/workspaces', { name: 'Team' })).body;
    await call('POST', `/workspaces/${space.id}/members`, {
      email: admin.user.email,
      role: 'ADMIN',
    });
    const asAdmin = await signedIn(origin, admin.user.id, `; workspace=${space.id}`);
    const plan = await asAdmin('POST', '/commands', { request: 'Block acme.com' });
    expect(plan.status).toBe(201);
    // The owner sees the plan but did not make it.
    const seen = (await call('GET', '/commands')).body.items;
    expect(seen).toEqual([]); // the owner's own workspace is another workspace
    const ownerInSpace = await signedIn(origin, owner.user.id, `; workspace=${space.id}`);
    expect((await ownerInSpace('GET', '/commands')).body.items[0]).toMatchObject({ mine: false });
    expect((await ownerInSpace('POST', `/commands/${plan.body.id}/approve`)).status).toBe(403);

    expect((await asAdmin('POST', `/commands/${plan.body.id}/cancel`)).status).toBe(204);
    expect((await asAdmin('POST', `/commands/${plan.body.id}/approve`)).status).toBe(409);
    expect(await prisma.blockedDomain.count({ where: { userId: space.id } })).toBe(0);
  });

  it('is not open to API keys', async () => {
    const { user } = await createTenant('cmd-key');
    const call = await signedIn(origin, user.id);
    const key = (await call('POST', '/api-keys', { name: 'k', scope: 'SEND' })).body.key;
    const response = await fetch(`${origin}/api/commands`, {
      headers: { authorization: `Bearer ${key}` },
    });
    expect(response.status).toBe(401);
  });
});

const csv = (...lines: string[]) => lines.join('\n');

describe('move-in assistant (#15)', () => {
  it('brings leads in through the mapping, adds them to a list and counts bad rows', async () => {
    const { user } = await createTenant('movein-leads');
    const call = await signedIn(origin, user.id);
    const file = csv(
      'Email Address,First Name,Job Title,Segment',
      'ann@acme.example,Ann,CTO,VIP',
      'not-an-email,Bob,CEO,',
      'cy@acme.example,Cy,,Cold',
    );
    const preview = await call('POST', '/move-in/preview', { kind: 'leads', csv: file });
    expect(preview.body).toMatchObject({
      rowCount: 3,
      mapping: {
        'Email Address': 'email',
        'First Name': 'firstName',
        'Job Title': 'title',
        Segment: 'custom',
      },
    });
    expect(await prisma.lead.count({ where: { userId: user.id } })).toBe(0); // a preview adds nothing

    const run = await call('POST', '/move-in/run', {
      kind: 'leads',
      csv: file,
      mapping: preview.body.mapping,
      listName: 'From Apollo',
    });
    expect(run.status).toBe(201);
    expect(run.body).toMatchObject({ rows: 3, added: 2, existing: 0, listName: 'From Apollo' });
    expect(run.body.invalid).toEqual([{ row: 3, reason: 'Not a valid email address' }]);
    const ann = await prisma.lead.findFirstOrThrow({
      where: { userId: user.id, email: 'ann@acme.example' },
    });
    expect(ann).toMatchObject({ firstName: 'Ann', title: 'CTO', custom: { Segment: 'VIP' } });
    expect(await prisma.leadListMember.count({ where: { list: { name: 'From Apollo' } } })).toBe(2);

    // The same file again changes nothing and reuses the list.
    const again = await call('POST', '/move-in/run', {
      kind: 'leads',
      csv: file,
      mapping: preview.body.mapping,
      listName: 'From Apollo',
    });
    expect(again.body).toMatchObject({ added: 0, existing: 2 });
    expect(await prisma.leadList.count({ where: { userId: user.id } })).toBe(1);
  });

  it('brings suppressions in with their reasons, and they stop emails', async () => {
    const { user, campaign } = await createSequence(2);
    const call = await signedIn(origin, user.id);
    const lead = await prisma.lead.findFirstOrThrow({ where: { userId: user.id } });
    const file = csv(
      'Address,Type',
      `${lead.email},Hard bounce`,
      'gone@example.com,unsubscribed',
      'GONE@example.com,duplicate row',
      'nope,spam',
    );
    const run = await call('POST', '/move-in/run', {
      kind: 'suppressions',
      csv: file,
      mapping: { Address: 'email', Type: 'reason' },
    });
    expect(run.body).toMatchObject({ rows: 4, added: 2, existing: 0 });
    expect(run.body.invalid).toHaveLength(1);
    const rows = await prisma.suppression.findMany({
      where: { userId: user.id },
      orderBy: { email: 'asc' },
    });
    expect(rows.map((row) => [row.email, row.reason])).toEqual(
      expect.arrayContaining([
        ['gone@example.com', 'UNSUBSCRIBE'],
        [lead.email, 'BOUNCE'],
      ]),
    );
    const stopped = await prisma.campaignLead.findFirstOrThrow({
      where: { campaignId: campaign.id, leadId: lead.id },
    });
    expect(stopped.status).toBe('BOUNCED');
  });

  it('brings blocked domains and addresses in', async () => {
    const { user } = await createTenant('movein-block');
    const call = await signedIn(origin, user.id);
    const run = await call('POST', '/move-in/run', {
      kind: 'blocklist',
      csv: csv('Domain', 'Acme.com', 'bad@example.org', 'hello world', 'acme.com'),
      mapping: { Domain: 'value' },
    });
    expect(run.body).toMatchObject({ rows: 4, added: 2, existing: 0, moreInvalid: 0 });
    expect(
      await prisma.blockedDomain.count({ where: { userId: user.id, domain: 'acme.com' } }),
    ).toBe(1);
    expect(
      await prisma.suppression.count({ where: { userId: user.id, email: 'bad@example.org' } }),
    ).toBe(1);
  });

  it('refuses a bad mapping, an empty file and too many rows', async () => {
    const { user } = await createTenant('movein-bad');
    const call = await signedIn(origin, user.id);
    expect(
      (
        await call('POST', '/move-in/run', {
          kind: 'leads',
          csv: 'A\nx@y.co',
          mapping: { A: 'firstName' },
        })
      ).status,
    ).toBe(400);
    expect((await call('POST', '/move-in/preview', { kind: 'leads', csv: 'Email' })).status).toBe(
      400,
    );
    const big = `Email\n${Array.from({ length: 5_001 }, (_, i) => `u${i}@big.example`).join('\n')}`;
    const over = await call('POST', '/move-in/run', {
      kind: 'leads',
      csv: big,
      mapping: { Email: 'email' },
    });
    expect(over.status).toBe(400);
    expect(await prisma.lead.count({ where: { userId: user.id } })).toBe(0);
  });
});
