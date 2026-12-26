import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askAi, keyCheck } from './ai.js';

const findUnique = vi.hoisted(() => {
  // Before the imports: the config reads these when it loads.
  vi.stubEnv('DATABASE_URL', 'postgresql://unit:unit@localhost:5432/unit');
  vi.stubEnv('SESSION_SECRET', 'unit-test-secret-with-32-plus-chars');
  return vi.fn();
});
vi.mock('../lib/infra.js', () => ({ prisma: { user: { findUnique } } }));

const answer = (status: number, body: unknown = {}) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
afterEach(() => vi.unstubAllGlobals());

describe('keyCheck', () => {
  it.each([
    [200, 'ok'],
    [429, 'limited'],
    [403, 'rejected'],
    [404, 'no_model'],
    [500, 'unavailable'],
  ])('reads HTTP %i as %s', async (status, result) => {
    answer(status);
    expect(await keyCheck.verify('a-test-key-of-some-length')).toBe(result);
  });

  it('runs the model instead of only reading its page', async () => {
    answer(200);
    await keyCheck.verify('a-test-key-of-some-length');
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toMatch(/:generateContent$/);
  });
});

describe('a wrong key and a wrong request are different problems', () => {
  const INVALID_KEY = {
    error: {
      message: 'API key not valid. Please pass a valid API key.',
      details: [{ reason: 'API_KEY_INVALID' }],
    },
  };
  const WRONG_REQUEST = { error: { message: 'Invalid JSON payload received.' } };

  it('refuses a key only when Google says the key is wrong', async () => {
    answer(400, INVALID_KEY);
    expect(await keyCheck.verify('a-test-key-of-some-length')).toBe('rejected');
    answer(400, WRONG_REQUEST);
    expect(await keyCheck.verify('a-test-key-of-some-length')).toBe('unavailable');
  });

  it.each([
    [400, INVALID_KEY, 'AI_NOT_CONFIGURED', /refused this workspace's key/],
    [400, WRONG_REQUEST, 'AI_UNAVAILABLE', /not available/],
    [429, {}, 'AI_LIMIT', /in a minute/],
    [
      429,
      { error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerDay' }] }] } },
      'AI_DAILY_LIMIT',
      /daily limit/,
    ],
  ])('HTTP %i becomes %s', async (status, body, code, message) => {
    findUnique.mockResolvedValue({ aiKey: 'a-plain-test-key' });
    answer(status, body);
    const failed = askAi('u1', { system: 's', task: 't', schema: z.object({ a: z.string() }) });
    await expect(failed).rejects.toMatchObject({
      code,
      message: expect.stringMatching(message),
    });
  });
});
