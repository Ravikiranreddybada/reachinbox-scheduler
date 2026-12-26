import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// A server with its own mail login asks new accounts to confirm their address.
// The transport stays "stream", so nothing leaves the machine.
vi.hoisted(() => {
  Object.assign(process.env, {
    SYSTEM_SMTP_HOST: 'smtp.example.com',
    SYSTEM_SMTP_USER: 'no-reply@example.com',
    SYSTEM_SMTP_PASSWORD: 'test-only',
  });
});

import { createApp } from '../app.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from '../services/activity.js';
import { inviteToWorkspace } from '../services/workspaceInvites.js';
import { emailCheckToken, fillSystemBody, resetToken } from '../services/passwordReset.js';

let server: Server;
let origin: string;

beforeAll(async () => {
  await redis.flushdb();
  server = createApp().listen(0);
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await Promise.all([emailQueue.close(), searchSyncQueue.close(), webhookQueue.close()]);
  await prisma.$disconnect();
  await redis.quit();
});

async function post(path: string, body: unknown) {
  // The sign-in limits are not under test here.
  const limits = await redis.keys('ri:http:*');
  if (limits.length) await redis.del(...limits);
  const response = await fetch(`${origin}/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: (await response.json()) as { code?: string; verify?: boolean },
    cookie: response.headers.get('set-cookie'),
  };
}

let count = 0;
async function signUp() {
  count += 1;
  const form = { name: 'New', email: `new-${count}@example.com`, password: 'first-password-1' };
  const answer = await post('/signup', form);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: form.email } });
  return { form, answer, user };
}
const mailsTo = (recipient: string) =>
  prisma.email.count({ where: { recipient, userId: 'system' } });

describe('checking the address of a new account', () => {
  it('gives no session at signup and sends a link instead', async () => {
    const { form, answer } = await signUp();
    expect(answer).toMatchObject({ status: 202, body: { verify: true }, cookie: null });
    expect(await mailsTo(form.email)).toBe(1);
    const html = await fillSystemBody({ recipient: form.email }, '<a href="{{verifyLink}}">x</a>');
    expect(html).toContain('/signin#verify=');
  });

  it('mails an invite from the server, and joins once the address is confirmed', async () => {
    const owner = await prisma.user.create({ data: { email: 'boss@example.com', name: 'Boss' } });
    const space = await prisma.user.create({
      data: { email: 'workspace-1@supmail.local', name: 'Team', ownerId: owner.id },
    });
    const email = `new-${count + 1}@example.com`;
    const sent = await inviteToWorkspace(space.id, owner.id, email, 'VIEWER');
    expect(sent).toMatchObject({ sentFrom: 'no-reply@example.com', link: null });
    const mail = await prisma.email.findFirstOrThrow({ where: { recipient: email } });
    expect(mail).toMatchObject({ userId: 'system' });
    expect(mail.body).toContain('Boss');

    const { form, user } = await signUp();
    const joined = () => prisma.workspaceMember.count({ where: { userId: user.id } });
    expect(await joined()).toBe(0);
    const confirm = await emailCheckToken(user.id);
    expect((await post('/login', { ...form, confirm })).status).toBe(200);
    expect(await joined()).toBe(1);
  });

  it('joins an invite after a password reset, because that link went to the address', async () => {
    const owner = await prisma.user.create({ data: { email: 'boss2@example.com', name: 'Boss' } });
    const space = await prisma.user.create({
      data: { email: 'workspace-2@supmail.local', name: 'Team', ownerId: owner.id },
    });
    const { form, user } = await signUp();
    await inviteToWorkspace(space.id, owner.id, form.email, 'MEMBER');
    const token = await resetToken(user);
    expect((await post('/reset', { token, password: 'second-password-2' })).status).toBe(200);
    expect(await prisma.workspaceMember.count({ where: { userId: user.id } })).toBe(1);
  });

  it('lets the person in only with both the password and the link', async () => {
    const { form, user } = await signUp();
    const login = { email: form.email, password: form.password };

    const early = await post('/login', login);
    expect(early).toMatchObject({
      status: 403,
      body: { code: 'EMAIL_NOT_VERIFIED' },
      cookie: null,
    });
    // A second try does not send a second email within a few minutes.
    expect(await mailsTo(form.email)).toBe(1);

    const other = await signUp();
    const wrong = await post('/login', { ...login, confirm: await emailCheckToken(other.user.id) });
    expect(wrong.status).toBe(403);

    const confirm = await emailCheckToken(user.id);
    const guess = await post('/login', { ...login, password: 'not-the-password', confirm });
    expect(guess.status).toBe(401);

    expect((await post('/login', { ...login, confirm })).status).toBe(200);
    expect((await post('/login', login)).status).toBe(200);
  });

  it('counts a password reset as proof of the address', async () => {
    const { form, user } = await signUp();
    const password = 'second-password-2';
    expect((await post('/reset', { token: await resetToken(user), password })).status).toBe(200);
    expect((await post('/login', { email: form.email, password })).status).toBe(200);
  });
});
