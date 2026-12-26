import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/infra.js', () => ({ prisma: {} }));
vi.stubEnv('DATABASE_URL', 'postgresql://unit:unit@localhost:5432/unit');
vi.stubEnv('SESSION_SECRET', 'unit-test-secret-with-32-plus-chars');
const { keyCheck } = await import('./ai.js');

const answer = (status: number, body: unknown = {}) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
afterEach(() => vi.unstubAllGlobals());

describe('keyCheck', () => {
  it.each([
    [200, 'ok'],
    [429, 'ok'],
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
