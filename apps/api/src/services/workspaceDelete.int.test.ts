import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCampaign, createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, enqueueDeliveries, searchSyncQueue } from '../queues/emailQueue.js';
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
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

/** An extra workspace with a member, a mailbox, a campaign and waiting emails. */
async function filled() {
  const owner = await createTenant('del-owner');
  const member = await createTenant('del-member');
  const call = await signedIn(origin, owner.user.id);
  const space = (await call('POST', '/workspaces', { name: 'Old team' })).body as { id: string };
  await call('POST', `/workspaces/${space.id}/members`, {
    email: member.user.email,
    role: 'ADMIN',
  });
  const user = await prisma.user.findUniqueOrThrow({ where: { id: space.id } });
  const sender = await prisma.sender.create({
    data: { userId: space.id, email: `box-${space.id}@example.com` },
  });
  const later = new Date(Date.now() + 3_600_000);
  const { emails } = await createCampaign({ user, sender }, 2, { scheduledAt: later });
  await enqueueDeliveries(emails);
  return { owner, member, call, space, emails };
}

describe('deleting a workspace', () => {
  it('removes everything in it and nothing else', async () => {
    const { owner, member, space, emails } = await filled();
    const mine = await createCampaign(owner, 1);
    const inside = `; workspace=${space.id}`;
    const call = await signedIn(origin, owner.user.id, inside);
    expect((await call('DELETE', `/workspaces/${space.id}`)).status).toBe(204);

    expect(await prisma.user.count({ where: { id: space.id } })).toBe(0);
    expect(await prisma.email.count({ where: { userId: space.id } })).toBe(0);
    expect(await prisma.workspaceMember.count({ where: { workspaceId: space.id } })).toBe(0);
    expect(await emailQueue.getJob(emails[0]!.id)).toBeFalsy();
    expect(await prisma.email.count({ where: { campaignId: mine.campaign.id } })).toBe(1);

    // A browser that still has the old workspace selected lands in its own.
    const asMember = await signedIn(origin, member.user.id, inside);
    expect((await asMember('GET', '/workspaces')).body.activeId).toBe(member.user.id);
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'workspace.deleted', workspaceId: owner.user.id },
    });
    expect(log.details).toEqual({ name: 'Old team', emails: 2 });
  });

  it('refuses an admin, a stranger and a personal workspace', async () => {
    const { owner, member, call, space } = await filled();
    const asAdmin = await signedIn(origin, member.user.id, `; workspace=${space.id}`);
    expect((await asAdmin('DELETE', `/workspaces/${space.id}`)).status).toBe(404);
    expect((await asAdmin('DELETE', `/workspaces/${owner.user.id}`)).status).toBe(404);
    expect((await call('DELETE', `/workspaces/${owner.user.id}`)).status).toBe(404);
    expect(await prisma.user.count({ where: { id: { in: [owner.user.id, space.id] } } })).toBe(2);
  });

  it('waits for an email that is being sent, and changes nothing until then', async () => {
    const { call, space, emails } = await filled();
    await prisma.email.update({
      where: { id: emails[0]!.id },
      data: { status: 'PROCESSING', processingStartedAt: new Date() },
    });
    expect(await call('DELETE', `/workspaces/${space.id}`)).toMatchObject({
      status: 409,
      body: { code: 'WORKSPACE_SENDING' },
    });
    const left = await prisma.email.findUniqueOrThrow({ where: { id: emails[1]!.id } });
    expect(left.status).toBe('SCHEDULED');

    // A send that crashed long ago does not block the delete for ever.
    await prisma.email.update({
      where: { id: emails[0]!.id },
      data: { processingStartedAt: new Date(Date.now() - 3_600_000) },
    });
    expect((await call('DELETE', `/workspaces/${space.id}`)).status).toBe(204);
  });
});
