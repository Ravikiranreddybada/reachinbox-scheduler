import type { Request, Response } from 'express';
import { expect, it, vi } from 'vitest';
import { verifyRequestOrigin } from './security.js';

vi.mock('../config/env.js', () => ({
  env: { WEB_ORIGIN: 'http://localhost:3000', WEB_ORIGIN_EXTRA: ['http://192.0.2.10:3000'] },
}));

function post(origin: string) {
  const next = vi.fn();
  const status = vi.fn((_code: number) => ({ json: vi.fn() }));
  const req = { method: 'POST', path: '/auth/login', get: () => origin };
  verifyRequestOrigin(req as unknown as Request, { status } as unknown as Response, next);
  return { allowed: next.mock.calls.length === 1, status };
}

it('accepts the main and the extra dashboard addresses, and refuses all others', () => {
  expect(post('http://localhost:3000').allowed).toBe(true);
  expect(post('http://192.0.2.10:3000').allowed).toBe(true);
  const other = post('http://192.0.2.11:3000');
  expect(other.allowed).toBe(false);
  expect(other.status).toHaveBeenCalledWith(403);
});
