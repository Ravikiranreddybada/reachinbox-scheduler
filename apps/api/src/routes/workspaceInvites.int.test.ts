import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Google is replaced: only the answer about who signed in matters here.
const google = vi.hoisted(() => ({ sub: '', email: '' }));
vi.hoisted(() => {
  Object.assign(process.env, { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
});
vi.mock('google-auth-library', () => ({
  OAuth2Client: class {
    generateAuthUrl({ state }: { state: string }) {
      return `https://google.example/?state=${state}`;
    }
    getToken() {
      return Promise.resolve({ tokens: { id_token: 'token' } });
    }
    verifyIdToken() {
      return Promise.resolve({
        getPayload: () => ({ ...google, email_verified: true, name: 'From Google' }),
      });
    }
  },
}));

import { createTenant } from '../../test/fixtures.js';
import { signedIn, startApp } from '../../test/http.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from '../services/activity.js';
import { claimAccount } from '../services/accountClaim.js';
import { fillInviteBody, inviteLink } from '../services/workspaceInvites.js';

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

let count = 0;
async function team() {
  count += 1;
  const { user, sender } = await createTenant('inviter');
  const call = await signedIn(origin, user.id);
  const space = (await call('POST', '/workspaces', { name: 'Team <b>' })).body as { id: string };
  const email = `guest-${count}-${user.id}@example.com`;
  const invite = (role = 'MEMBER', address = email) =>
    call('POST', `/workspaces/${space.id}/members`, { email: address, role });
  return { user, sender, call, space, email, invite };
}
const connect = (id: string) =>
  prisma.sender.update({
    where: { id },
    data: { smtpUser: 'me', smtpPassword: encryptSecret('test-only') },
  });
const roleOf = async (workspaceId: string, email: string) =>
  (await prisma.workspaceMember.findFirst({ where: { workspaceId, user: { email } } }))?.role;
const tokenOf = (link: string) => link.split('#invite=')[1]!;

async function signUp(email: string) {
  const response = await fetch(`${origin}/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Guest', email, password: 'test-password-1' }),
  });
  expect(response.status).toBe(201);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  return { user, call: await signedIn(origin, user.id) };
}

async function googleSignIn(email: string) {
  Object.assign(google, { sub: `sub-${email}`, email });
  const start = await fetch(`${origin}/auth/google`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
  const nonce = /google_oauth_nonce=([^;]+)/.exec(start.headers.get('set-cookie')!)![1]!;
  const end = await fetch(`${origin}/auth/google/callback?code=x&state=${state}`, {
    redirect: 'manual',
    headers: { cookie: `google_oauth_nonce=${nonce}` },
  });
  expect(end.headers.get('location')).not.toContain('auth_error');
}

describe('workspace invites', () => {
  it('sends the invite from a connected mailbox of the person who invites', async () => {
    const { user, sender, email, invite, space, call } = await team();
    await connect(sender.id);
    const answer = await invite('VIEWER');
    expect(answer).toMatchObject({ status: 202, body: { sentFrom: sender.email, link: null } });

    const mail = await prisma.email.findFirstOrThrow({
      where: { recipient: email },
      include: { campaign: true },
    });
    expect(mail).toMatchObject({ userId: user.id, status: 'SCHEDULED' });
    expect(mail.campaign.kind).toBe('INVITE');
    expect(mail.body).toContain('Team &lt;b&gt;');
    expect(mail.body).not.toContain('#invite=');
    expect(await fillInviteBody(mail, mail.body!)).toContain('/signup#invite=');
    expect(await emailQueue.getJob(mail.id)).toBeTruthy();

    // The hidden campaign stays out of the campaign list, and the invite is shown.
    expect((await call('GET', '/campaigns')).body.items).toHaveLength(0);
    const list = (await call('GET', '/workspaces')).body.items;
    expect(list.find((item: { id: string }) => item.id === space.id).invites).toMatchObject([
      { email, role: 'VIEWER' },
    ]);
    // A second email needs a pause.
    expect(await invite()).toMatchObject({ status: 409, body: { code: 'INVITE_COOLDOWN' } });
  });

  it('says that no email was sent and gives a link when no mailbox can send', async () => {
    const { user, sender, email, invite } = await team();
    const answer = await invite();
    expect(answer).toMatchObject({ status: 202, body: { sentFrom: null } });
    expect(answer.body.link).toContain('/signup#invite=');
    expect(await prisma.email.count({ where: { recipient: email } })).toBe(0);

    // A blocked address would be cancelled by the worker later, so it counts as "cannot send".
    await connect(sender.id);
    await prisma.suppression.create({ data: { userId: user.id, email, reason: 'MANUAL' } });
    expect((await invite()).body.sentFrom).toBeNull();
  });

  it('does not join a password account without the link, and joins it with the link', async () => {
    const { email, invite, space } = await team();
    const { link } = (await invite('ADMIN')).body;
    const guest = await signUp(email);
    expect(await roleOf(space.id, email)).toBeUndefined();

    const other = await createTenant('other');
    const wrong = await signedIn(origin, other.user.id);
    expect(
      await wrong('POST', '/workspaces/invites/accept', { token: tokenOf(link) }),
    ).toMatchObject({ status: 403, body: { code: 'INVITE_OTHER_ADDRESS' } });
    const joined = await guest.call('POST', '/workspaces/invites/accept', { token: tokenOf(link) });
    expect(joined).toEqual({ status: 200, body: { activeId: space.id } });
    expect(await roleOf(space.id, email)).toBe('ADMIN');
    // The used link only opens the workspace again, and not for a removed member.
    const again = () => guest.call('POST', '/workspaces/invites/accept', { token: tokenOf(link) });
    expect((await again()).status).toBe(200);
    await prisma.workspaceMember.deleteMany({ where: { userId: guest.user.id } });
    expect((await again()).status).toBe(400);
    expect(await roleOf(space.id, email)).toBeUndefined();
  });

  it('joins at the first Google sign-in, because Google proves the address', async () => {
    const { email, invite, space } = await team();
    await invite('VIEWER');
    await googleSignIn(email);
    expect(await roleOf(space.id, email)).toBe('VIEWER');
    expect(await prisma.workspaceInvite.count({ where: { email } })).toBe(0);
    const log = await prisma.auditLog.findFirst({
      where: { workspaceId: space.id, action: 'member.joined' },
    });
    expect(log).toBeTruthy();
  });

  it('refuses a cancelled, expired or foreign token', async () => {
    const { email, invite, space, call } = await team();
    const first = (await invite()).body;
    expect(
      (await call('DELETE', `/workspaces/${space.id}/invites/${first.invite.id}`)).status,
    ).toBe(204);
    const guest = await signUp(email);
    const accept = (token: string) => guest.call('POST', '/workspaces/invites/accept', { token });
    expect((await accept(tokenOf(first.link))).body.code).toBe('INVITE_INVALID');
    expect((await accept('x'.repeat(40))).body.code).toBe('INVITE_INVALID');

    const old = await prisma.workspaceInvite.create({
      data: { workspaceId: space.id, email, expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await accept(tokenOf(await inviteLink(old.id)))).body.code).toBe('INVITE_INVALID');
    await googleSignIn(email);
    expect(await roleOf(space.id, email)).toBeUndefined();
  });

  it('lets only managers invite, see and cancel invites', async () => {
    const { invite, space, call } = await team();
    const made = (await invite()).body;
    const member = await createTenant('plain-member');
    await call('POST', `/workspaces/${space.id}/members`, { email: member.user.email });
    const asMember = await signedIn(origin, member.user.id);
    const list = (await asMember('GET', '/workspaces')).body.items;
    expect(list.find((item: { id: string }) => item.id === space.id).invites).toEqual([]);
    const cancel = `/workspaces/${space.id}/invites/${made.invite.id}`;
    expect((await asMember('DELETE', cancel)).status).toBe(403);
    expect(
      (await asMember('POST', `/workspaces/${space.id}/members`, { email: 'x@y.example' })).status,
    ).toBe(403);
    expect(await prisma.workspaceInvite.count({ where: { id: made.invite.id } })).toBe(1);
    await vi.waitFor(async () =>
      expect(
        await prisma.notification.count({
          where: { userId: member.user.id, type: 'workspace.added' },
        }),
      ).toBe(1),
    );
  });

  it('ends the invites of an admin who is demoted or removed', async () => {
    const { space, call } = await team();
    const admin = await createTenant('ex-admin');
    const members = `/workspaces/${space.id}/members`;
    const asAdmin = await signedIn(origin, admin.user.id);
    const open = () => prisma.workspaceInvite.count({ where: { workspaceId: space.id } });
    for (const end of ['PATCH', 'DELETE']) {
      await call('POST', members, { email: admin.user.email, role: 'ADMIN' });
      await asAdmin('POST', members, { email: `${end}-${admin.user.email}`, role: 'ADMIN' });
      expect(await open()).toBe(1);
      const body = end === 'PATCH' ? { role: 'MEMBER' } : undefined;
      expect((await call(end, `${members}/${admin.user.id}`, body)).status).toBeLessThan(300);
      expect(await open()).toBe(0);
    }
  });

  it('ends the open invites of an account that Google claims', async () => {
    const { user, invite, space } = await team();
    await invite();
    await claimAccount(user.id);
    expect(await prisma.workspaceInvite.count({ where: { workspaceId: space.id } })).toBe(0);
  });
});
