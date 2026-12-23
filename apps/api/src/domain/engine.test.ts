import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readOptions, readSchedule, scheduleSchema } from './campaignConfig.js';
import { renderBody, renderSubject } from './personalize.js';
import { localDay, nextSendTime, startOfNextDay } from './sendWindow.js';
import { chooseVariant } from './variants.js';

const schedule = (value: object = {}) =>
  readSchedule({ timezone: 'America/New_York', from: '09:00', to: '17:00', ...value });
const next = (value: object, at: string) =>
  nextSendTime(schedule(value), new Date(at))?.toISOString() ?? null;

describe('send window', () => {
  it('keeps a time that is already inside the window', () => {
    expect(next({}, '2026-12-23T15:00:00Z')).toBe('2026-12-23T15:00:00.000Z');
  });
  it('moves an early time to the opening of the same day', () => {
    expect(next({}, '2026-12-23T05:30:00Z')).toBe('2026-12-23T14:00:00.000Z');
  });
  it('skips the weekend', () => {
    // Friday 17:00 in New York is already closed.
    expect(next({}, '2026-12-25T22:00:00Z')).toBe('2026-12-28T14:00:00.000Z');
  });
  it('keeps 09:00 local time across a daylight-saving change', () => {
    expect(next({ days: [0] }, '2026-03-07T12:00:00Z')).toBe('2026-03-08T13:00:00.000Z');
  });
  it('waits for the start date and stops at the end date', () => {
    expect(next({ startsAt: '2027-01-04T00:00:00Z' }, '2026-12-23T15:00:00Z')).toBe(
      '2027-01-04T14:00:00.000Z',
    );
    expect(next({ endsAt: '2026-12-23T14:00:00Z' }, '2026-12-23T15:00:00Z')).toBeNull();
  });
  it('uses the local calendar day for daily limits', () => {
    const at = new Date('2026-12-24T03:00:00Z');
    expect(localDay(at, 'America/New_York')).toBe('2026-12-23');
    expect(startOfNextDay(at, 'America/New_York').toISOString()).toBe('2026-12-24T05:00:00.000Z');
  });
  it('rejects a window that closes before it opens', () => {
    expect(scheduleSchema.safeParse({ from: '18:00', to: '09:00' }).success).toBe(false);
  });
});

describe('personalisation', () => {
  const lead = {
    email: 'a@b.co',
    firstName: 'Ann <b>',
    lastName: '',
    company: '',
    title: '',
    location: '',
    phone: '',
    website: '',
    linkedin: '',
    custom: { 'Team Size': 12 },
  };
  it('fills variables, custom columns and fallbacks', () => {
    expect(renderSubject('{{first_name}} at {{company|your team}}, {{team size}}', lead)).toBe(
      'Ann <b> at your team, 12',
    );
  });
  it('escapes lead data in HTML and removes line breaks from subjects', () => {
    expect(renderBody('<p>{{firstName}}</p>', lead)).toBe('<p>Ann &lt;b&gt;</p>');
    expect(renderSubject('Hi {{firstName}}', { ...lead, firstName: 'A\r\nBcc: x' })).toBe(
      'Hi A Bcc: x',
    );
  });
});

describe('variant split', () => {
  const variants = [{ id: 'a' }, { id: 'b' }];
  it('is stable for one lead', () => {
    expect(chooseVariant(variants, 'x')).toBe(chooseVariant(variants, 'x'));
  });
  it('picks the winner only after enough sends', () => {
    const early = [
      { id: 'a', sent: 40, wins: 0 },
      { id: 'b', sent: 5, wins: 5 },
    ];
    const ready = [
      { id: 'a', sent: 40, wins: 1 },
      { id: 'b', sent: 40, wins: 9 },
    ];
    const seeds = Array.from({ length: 40 }, (_, i) => String(i));
    expect(new Set(seeds.map((s) => chooseVariant(variants, s, early)!.id)).size).toBe(2);
    expect(new Set(seeds.map((s) => chooseVariant(variants, s, ready)!.id))).toEqual(
      new Set(['b']),
    );
  });
});

describe('tracking tokens', () => {
  let tracking: typeof import('../lib/tracking.js');
  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://unused');
    vi.stubEnv('SESSION_SECRET', 'unit-test-secret-with-at-least-32-chars');
    vi.stubEnv('DATA_ENCRYPTION_KEY', 'dGVzdC1vbmx5LWtleS0zMi1ieXRlcy1sb25nLTEyMzQ=');
    tracking = await import('../lib/tracking.js');
  });
  it('round-trips and rejects a changed target', () => {
    const token = tracking.signToken({ e: '1', u: 'https://a.co' });
    expect(tracking.readToken(token)).toEqual({ e: '1', u: 'https://a.co' });
    const forged = Buffer.from('{"e":"1","u":"https://evil.co"}').toString('base64url');
    expect(tracking.readToken(`${forged}.${token.split('.')[1]}`)).toBeNull();
  });
  it('rewrites web links only', () => {
    const html = tracking.trackLinks(
      '<a href="https://a.co/?x=1&amp;y=2">a</a><a href="mailto:a@b.co">m</a>',
      'e1',
    );
    expect(html).toContain('/t/c/');
    expect(html).toContain('mailto:a@b.co');
    const token = /\/t\/c\/([^"]+)/.exec(html)![1]!;
    expect(tracking.readToken(token)).toEqual({ e: 'e1', u: 'https://a.co/?x=1&y=2' });
  });
});

it('fills option defaults for old rows', () => {
  expect(readOptions({}).stopOnReply).toBe(true);
});
