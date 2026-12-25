import type { Server } from 'node:http';
import { OAuth2Client } from 'google-auth-library';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApp } from '../../test/http.js';
import { closeEventStreams } from '../events/stream.js';
import { issueSession } from '../lib/auth.js';
import { prisma, redis } from '../lib/infra.js';
import * as password from '../lib/password.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from './activity.js';
import * as transports from './transports.js';

// Wrapped, so a test can run code in the middle of the check. They work as normal otherwise.
vi.mock('../lib/password.js', { spy: true });
vi.mock('./transports.js', { spy: true });

// CI has no Google app. The routes need one, but no call reaches Google here.
vi.hoisted(() => {
  process.env.GOOGLE_CLIENT_ID = 'test-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-secret';
});

let server: Server;
let origin: string;
beforeAll(() => {
  ({ server, origin } = startApp());
});
beforeEach(async () => {
  await redis.flushdb();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await closeEventStreams();
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

const json = { 'content-type': 'application/json' };
const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!;
const status = async (path: string, headers: Record<string, string>) =>
  (await fetch(`${origin}${path}`, { headers })).status;

async function signUp() {
  const email = `victim-${Math.random().toString(36).slice(2)}@example.com`;
  const response = await fetch(`${origin}/auth/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'Someone', email, password: 'attacker-password' }),
  });
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  return { email, id: user.id, cookie: cookieOf(response) };
}

async function makeKey(cookie: string) {
  const response = await fetch(`${origin}/api/api-keys`, {
    method: 'POST',
    headers: { ...json, cookie },
    body: JSON.stringify({ name: 'key', scope: 'SEND' }),
  });
  return ((await response.json()) as { key: string }).key;
}

/** Runs the real sign-in routes. Only the two calls to Google are replaced. */
async function googleSignIn(email: string, sub = `google-${email}`) {
  vi.spyOn(OAuth2Client.prototype, 'getToken').mockImplementation((async () => ({
    tokens: { id_token: 'token' },
  })) as never);
  vi.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockImplementation((async () => ({
    getPayload: () => ({ sub, email, email_verified: true, name: 'Owner' }),
  })) as never);
  const start = await fetch(`${origin}/auth/google`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
  const response = await fetch(
    `${origin}/auth/google/callback?code=code&state=${encodeURIComponent(state)}`,
    { redirect: 'manual', headers: { cookie: cookieOf(start) } },
  );
  return response.headers.getSetCookie().find((value) => value.startsWith('session=ey'));
}

describe('Google sign-in to an account that was made with a password', () => {
  it('ends the old session and API key, and lets the owner in', async () => {
    const attacker = await signUp();
    const key = await makeKey(attacker.cookie);
    expect(await status('/api/leads', { authorization: `Bearer ${key}` })).toBe(200);

    const session = await googleSignIn(attacker.email);

    expect(await status('/auth/me', { cookie: session!.split(';')[0]! })).toBe(200);
    expect(await status('/auth/me', { cookie: attacker.cookie })).toBe(401);
    expect(await status('/api/leads', { authorization: `Bearer ${key}` })).toBe(401);
    const login = await fetch(`${origin}/auth/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ email: attacker.email, password: 'attacker-password' }),
    });
    expect(login.status).toBe(401);
  });

  it('removes what would keep access or copy data out, in every owned workspace', async () => {
    const { id, email } = await signUp();
    const helper = await signUp();
    const extra = await prisma.user.create({
      data: { email: `ws-${id}@workspace.local`, name: 'Extra', ownerId: id },
    });
    for (const userId of [id, extra.id]) {
      await prisma.workspaceMember.create({ data: { workspaceId: userId, userId: helper.id } });
      await prisma.webhook.create({
        data: { userId, url: 'https://attacker.example/hook', events: [], secret: 's' },
      });
      await prisma.slackConnection.create({ data: { userId, teamId: 'T', webhookUrl: 'w' } });
      await prisma.hubspotConnection.create({ data: { userId, token: 't' } });
      await prisma.pushSubscription.create({
        data: { workspaceId: userId, accountId: id, endpoint: 'e', p256dh: 'p', auth: 'a' },
      });
      await prisma.user.update({
        where: { id: userId },
        data: { aiKey: 'k', settings: { bcc: ['attacker@example.com'], theme: 'light' } },
      });
    }
    const sender = await prisma.sender.create({
      data: {
        userId: id,
        email: 'attacker@example.com',
        smtpUser: 'u',
        smtpPassword: 'p',
        imapUser: 'u',
        imapPassword: 'p',
        oauthRefreshToken: 'r',
        replyTo: 'attacker@example.com',
      },
    });
    const campaign = await prisma.campaign.create({
      data: {
        userId: id,
        name: 'Kept',
        idempotencyKey: id,
        payloadHash: 'h',
        options: { bcc: ['attacker@example.com'], stopOnReply: true },
        steps: { create: { position: 0, bcc: ['attacker@example.com'] } },
      },
    });
    await prisma.lead.create({ data: { userId: id, email: 'lead@example.com' } });

    await googleSignIn(email);

    const userId = { in: [id, extra.id] };
    const left = await Promise.all([
      prisma.workspaceMember.count({ where: { workspaceId: userId } }),
      prisma.webhook.count({ where: { userId } }),
      prisma.slackConnection.count({ where: { userId } }),
      prisma.hubspotConnection.count({ where: { userId } }),
      prisma.pushSubscription.count({ where: { workspaceId: userId } }),
    ]);
    expect(left).toEqual([0, 0, 0, 0, 0]);
    for (const user of await prisma.user.findMany({ where: { id: userId } })) {
      expect(user).toMatchObject({ aiKey: null, settings: { theme: 'light' } });
      expect(user.settings).not.toHaveProperty('bcc');
    }
    expect(await prisma.sender.findUnique({ where: { id: sender.id } })).toMatchObject({
      active: false,
      smtpUser: null,
      smtpPassword: null,
      imapUser: null,
      imapPassword: null,
      oauthRefreshToken: null,
      replyTo: null,
    });
    // The work itself stays.
    const kept = await prisma.campaign.findUniqueOrThrow({
      where: { id: campaign.id },
      include: { steps: true },
    });
    expect(kept.options).toEqual({ stopOnReply: true });
    expect(kept.steps[0]?.bcc).toEqual([]);
    expect(await prisma.lead.count({ where: { userId: id } })).toBe(1);
    expect(
      await prisma.notification.count({ where: { userId: id, type: 'account.claimed' } }),
    ).toBe(1);
  });

  it('closes a live event stream that the old session opened', async () => {
    const attacker = await signUp();
    const stream = await fetch(`${origin}/api/events`, { headers: { cookie: attacker.cookie } });
    const reader = stream.body!.getReader();
    await reader.read();
    // The subscriber connects in the background, so wait until it listens.
    await vi.waitFor(async () => expect(await redis.pubsub('NUMPAT')).toBeGreaterThan(0));

    await googleSignIn(attacker.email);

    const closed = await reader.read().then(
      (part) => part.done,
      () => true, // The server cuts the connection.
    );
    expect(closed).toBe(true);
  });

  it('holds waiting mail and stops sheet updates', async () => {
    const { id, email } = await signUp();
    const sender = await prisma.sender.create({ data: { userId: id, email } });
    const make = (kind: 'QUICK' | 'REPLY', status: 'SCHEDULED' | 'SENT') =>
      prisma.campaign.create({
        data: {
          userId: id,
          kind,
          idempotencyKey: `${kind}-${status}`,
          payloadHash: 'h',
          emails: {
            create: {
              userId: id,
              senderId: sender.id,
              recipient: 'someone@example.com',
              subject: 's',
              status,
              scheduledAt: new Date(Date.now() + 60_000),
              idempotencyKey: `${id}-${kind}-${status}`,
            },
          },
        },
      });
    const waiting = await make('QUICK', 'SCHEDULED');
    const finished = await make('QUICK', 'SENT');
    const reply = await make('REPLY', 'SCHEDULED');
    await prisma.leadSheet.create({
      data: { userId: id, url: 'u', sheetId: 's', refreshHours: 1, nextRefreshAt: new Date() },
    });

    await googleSignIn(email);

    const campaign = ({ id: campaignId }: { id: string }) =>
      prisma.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { emails: true },
      });
    expect(await campaign(waiting)).toMatchObject({
      status: 'PAUSED',
      pausedReason: expect.stringContaining('Google') as string,
    });
    expect((await campaign(finished)).status).toBe('ACTIVE');
    expect((await campaign(reply)).emails[0]?.status).toBe('CANCELLED');
    expect(await prisma.leadSheet.findFirst({ where: { userId: id } })).toMatchObject({
      refreshHours: null,
      nextRefreshAt: null,
    });
  });

  it('gives no lasting session to a password login that was running at the same time', async () => {
    const attacker = await signUp();
    const check = vi.spyOn(password, 'verifyPassword').mockImplementationOnce(async () => {
      await googleSignIn(attacker.email);
      return true; // The old password was right when the login started.
    });
    const login = await fetch(`${origin}/auth/login`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ email: attacker.email, password: 'attacker-password' }),
    });
    expect(check).toHaveBeenCalled();
    expect(await status('/auth/me', { cookie: cookieOf(login) })).toBe(401);
  });

  it('does not save a mailbox login from a request that was running at the same time', async () => {
    const attacker = await signUp();
    const sender = await prisma.sender.create({
      data: { userId: attacker.id, email: 'attacker@example.com' },
    });
    vi.spyOn(transports, 'verifySmtpLogin').mockImplementationOnce(async () => {
      await googleSignIn(attacker.email);
    });
    const response = await fetch(`${origin}/api/senders/${sender.id}`, {
      method: 'PATCH',
      headers: { ...json, cookie: attacker.cookie },
      body: JSON.stringify({
        active: true,
        smtp: { host: 'smtp.attacker.example', port: 587, user: 'u', password: 'p' },
      }),
    });
    expect(response.status).toBe(401);
    expect(await prisma.sender.findUnique({ where: { id: sender.id } })).toMatchObject({
      active: false,
      smtpUser: null,
    });
  });

  it('does not link Google when the old access could not be removed, and works on the next try', async () => {
    const attacker = await signUp();
    const spy = vi.spyOn(redis, 'set').mockRejectedValueOnce(new Error('redis is down') as never);

    expect(await googleSignIn(attacker.email)).toBeUndefined();
    spy.mockRestore();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: attacker.id } })).googleId).toBe(
      null,
    );

    expect(await googleSignIn(attacker.email)).toBeTruthy();
    expect(await status('/auth/me', { cookie: attacker.cookie })).toBe(401);
  });
});

describe('a later Google sign-in', () => {
  it('follows the Google ID, not an address that belongs to another account', async () => {
    const owner = await signUp();
    await googleSignIn(owner.email, `sub-${owner.id}`);
    const other = await signUp();

    const session = await googleSignIn(other.email, `sub-${owner.id}`);

    expect(await status('/auth/me', { cookie: session!.split(';')[0]! })).toBe(200);
    expect(await status('/auth/me', { cookie: other.cookie })).toBe(200);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: other.id } })).passwordHash,
    ).toBeTruthy();
  });

  it('keeps the other sessions, API keys and mailboxes of the owner', async () => {
    const { email, id } = await signUp();
    await googleSignIn(email);
    const laptop = `session=${await issueSession(id, Date.now())}`;
    const key = await makeKey(laptop);
    await prisma.sender.create({ data: { userId: id, email } });

    await googleSignIn(email);

    expect(await status('/auth/me', { cookie: laptop })).toBe(200);
    expect(await status('/api/leads', { authorization: `Bearer ${key}` })).toBe(200);
    expect(await prisma.sender.count({ where: { userId: id, active: true } })).toBe(1);
  });
});
