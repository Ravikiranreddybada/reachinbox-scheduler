import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'postgresql://unit:unit@localhost:5432/unit');
  vi.stubEnv('SESSION_SECRET', 'unit-test-secret-with-32-plus-chars');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const load = async () => (await import('./env.js')).env;

describe('sign-in callbacks', () => {
  it('follow the public API address when they are not set', async () => {
    vi.stubEnv('API_PUBLIC_URL', 'https://mail.example/backend/');
    vi.stubEnv('GOOGLE_MAILBOX_REDIRECT_URI', '');
    vi.stubEnv('MICROSOFT_REDIRECT_URI', '');
    const env = await load();
    expect(env.GOOGLE_MAILBOX_REDIRECT_URI).toBe(
      'https://mail.example/backend/auth/google-mailbox/callback',
    );
    expect(env.MICROSOFT_REDIRECT_URI).toBe('https://mail.example/backend/auth/microsoft/callback');
  });

  it('keep an address that is set', async () => {
    vi.stubEnv('GOOGLE_MAILBOX_REDIRECT_URI', 'https://other.example/cb');
    expect((await load()).GOOGLE_MAILBOX_REDIRECT_URI).toBe('https://other.example/cb');
  });
});
