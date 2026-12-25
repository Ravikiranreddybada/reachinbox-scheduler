import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApp } from '../../test/http.js';
import { prisma, redis } from '../lib/infra.js';
import { emailQueue, searchSyncQueue } from '../queues/emailQueue.js';
import { webhookQueue } from '../services/activity.js';
import { resetToken } from '../services/passwordReset.js';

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

const post = async (path: string, body: unknown) => {
  const response = await fetch(`${origin}/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as { error?: string };
  return {
    status: response.status,
    error: payload.error,
    cookie: response.headers.get('set-cookie'),
  };
};
const person = () => ({
  name: 'New Person',
  email: `New-${Date.now()}-${Math.random().toString(36).slice(2)}@Example.com`,
  password: 'only-for-this-test',
});

describe('email and password sign-in', () => {
  it('signs up, stores no plain password, and opens a session', async () => {
    const form = person();
    const result = await post('/signup', form);
    const session = result.cookie!.split(';')[0]!;
    const me = await fetch(`${origin}/auth/me`, { headers: { cookie: session } });
    const stored = await prisma.user.findUnique({ where: { email: form.email.toLowerCase() } });

    expect(result.status).toBe(201);
    expect(result.cookie).toContain('HttpOnly');
    expect(((await me.json()) as { user: { name: string } }).user.name).toBe('New Person');
    expect(stored?.passwordHash).toBeTruthy();
    expect(stored?.passwordHash).not.toContain(form.password);
  });

  it('refuses a second account with the same email', async () => {
    const form = person();
    await post('/signup', form);
    expect((await post('/signup', { ...form, email: form.email.toUpperCase() })).status).toBe(409);
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const form = person();
    await post('/signup', form);
    const wrong = await post('/login', { ...form, password: 'not-the-password' });
    const unknown = await post('/login', { ...form, email: 'nobody@example.com' });

    expect([wrong.status, wrong.cookie]).toEqual([401, null]);
    expect(unknown).toEqual(wrong);
    expect((await post('/login', form)).status).toBe(200);
  });

  it('tells a Google user to use Google', async () => {
    const { email, password, name } = person();
    await prisma.user.create({ data: { email: email.toLowerCase(), name, googleId: email } });
    expect((await post('/login', { email, password })).error).toContain('Google');
  });

  it('refuses a short password and too many attempts', async () => {
    const form = { ...person(), password: 'short' };
    const answers = [];
    for (let i = 0; i < 11; i += 1) answers.push((await post('/login', form)).status);
    expect(answers[0]).toBe(400);
    expect(answers.at(-1)).toBe(429);
  });
});

describe('password reset', () => {
  it('removes the API keys that the account made, along with its sessions', async () => {
    const form = person();
    const session = (await post('/signup', form)).cookie!.split(';')[0]!;
    const created = await fetch(`${origin}/api/api-keys`, {
      method: 'POST',
      headers: { cookie: session, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'old', scope: 'SEND' }),
    });
    const { key } = (await created.json()) as { key: string };
    const useKey = async () =>
      (await fetch(`${origin}/api/leads`, { headers: { authorization: `Bearer ${key}` } })).status;
    expect(await useKey()).toBe(200);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: form.email.toLowerCase() },
    });
    const reset = await post('/reset', {
      token: await resetToken(user),
      password: 'a-new-password-1',
    });

    expect(reset.status).toBe(200);
    expect(await useKey()).toBe(401);
  });
});

describe('password reset on a server that delivers nothing', () => {
  it('says so instead of claiming the email was sent', async () => {
    const options = await fetch(`${origin}/auth/options`);
    expect(await options.json()).toEqual({ passwordReset: false });
    const asked = await post('/forgot', { email: 'someone@example.com' });
    expect(asked.status).toBe(503);
  });
});

describe('a session check that cannot be made', () => {
  it('answers 503 and keeps the cookie, then works again', async () => {
    const session = (await post('/signup', person())).cookie!.split(';')[0]!;
    const me = () => fetch(`${origin}/auth/me`, { headers: { cookie: session } });
    const spy = vi.spyOn(redis, 'mget').mockRejectedValueOnce(new Error('redis is down'));
    const during = await me();
    spy.mockRestore();

    expect(during.status).toBe(503);
    expect(during.headers.get('set-cookie')).toBeNull();
    expect((await me()).status).toBe(200);
  });

  it('still answers 401 and clears the cookie for a token that is not ours', async () => {
    const response = await fetch(`${origin}/auth/me`, { headers: { cookie: 'session=forged' } });
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toContain('session=;');
  });
});

describe('a failed redirect back to the app', () => {
  it('carries a code, not a sentence', async () => {
    const response = await fetch(`${origin}/auth/google/callback?code=x&state=y`, {
      redirect: 'manual',
    });
    const target = new URL(response.headers.get('location')!);
    expect(target.searchParams.get('auth_error')).toBe('google_failed');
  });
});
