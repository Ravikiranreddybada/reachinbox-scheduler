import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.js';
import { issueSession } from '../src/lib/auth.js';

/** Starts the real app on a free port. */
export function startApp(): { server: Server; origin: string } {
  const server = createApp().listen(0);
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

/** A small HTTP client that is signed in as one user. */
export async function signedIn(origin: string, userId: string, extraCookies = '') {
  const cookie = `session=${await issueSession(userId)}${extraCookies}`;
  return async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${origin}/api${path}`, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  };
}
