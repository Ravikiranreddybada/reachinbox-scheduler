import { describe, expect, it, vi } from 'vitest';
import { optionsSchema, scheduleSchema } from './campaignConfig.js';
import { planFirstSends } from './firstSends.js';
import { easter, holidayOn, holidaysOf } from './holidays.js';
import { leadZone, readZone, zoneOfPlace } from './leadZone.js';
import { returnDate } from './outOfOffice.js';
import { holidayAt, leadSchedule, nextSendTime, windowCloses } from './sendWindow.js';

// Hoisted above the imports by vitest.
vi.mock('../config/env.js', () => ({ env: { MIN_SEND_INTERVAL_MS: 1_000 } }));

const ny = (value: object = {}) =>
  scheduleSchema.parse({ timezone: 'America/New_York', from: '09:00', to: '17:00', ...value });

describe('lead time zone', () => {
  it('reads a zone column, a short name or an offset', () => {
    expect(leadZone({ custom: { Timezone: 'Asia/Tokyo' }, location: '' })).toBe('Asia/Tokyo');
    expect(leadZone({ custom: { tz: 'PST' }, location: '' })).toBe('America/Los_Angeles');
    expect(leadZone({ custom: { time_zone: 'UTC+2' }, location: '' })).toBe('Etc/GMT-2');
    expect(readZone('GMT-5')).toBe('Etc/GMT+5');
    expect(readZone('Mars/Base')).toBeNull();
    expect(readZone('Paris')).toBeNull();
  });

  it('falls back to the location when the column is not a zone', () => {
    expect(leadZone({ custom: { timezone: 'soon' }, location: 'London, UK' })).toBe(
      'Europe/London',
    );
    expect(zoneOfPlace('Austin, TX')).toBe('America/Chicago');
    expect(zoneOfPlace('Washington, DC')).toBe('America/New_York');
    expect(zoneOfPlace('Seattle, Washington, United States')).toBe('America/Los_Angeles');
    expect(zoneOfPlace('São Paulo, Brazil')).toBe('America/Sao_Paulo');
    expect(zoneOfPlace('Bengaluru, Karnataka, India')).toBe('Asia/Kolkata');
  });

  it('does not guess a country that has several zones', () => {
    expect(zoneOfPlace('USA')).toBeNull();
    expect(zoneOfPlace('Canada')).toBeNull();
    expect(zoneOfPlace('Remote')).toBeNull();
    expect(leadZone({ custom: {}, location: '' })).toBeNull();
  });

  it('moves only the hours, and only when asked', () => {
    const lead = { custom: { timezone: 'Asia/Tokyo' }, location: '' };
    expect(leadSchedule(ny(), lead).timezone).toBe('America/New_York');
    expect(leadSchedule(ny({ leadTimezone: true }), lead).timezone).toBe('Asia/Tokyo');
    const unknown = ny({ leadTimezone: true });
    expect(leadSchedule(unknown, { custom: {}, location: '' })).toBe(unknown);
  });
});

describe('holidays', () => {
  it('finds Easter', () => {
    expect(easter(2025).toISOString().slice(0, 10)).toBe('2025-04-20');
    expect(easter(2026).toISOString().slice(0, 10)).toBe('2026-04-05');
    expect(easter(2027).toISOString().slice(0, 10)).toBe('2027-03-28');
  });

  it('keeps the rule days of each country', () => {
    expect(holidayOn(['US'], 2026, 11, 26)).toBe('Thanksgiving (US)');
    expect(holidayOn(['CA'], 2026, 5, 18)).toBe('Victoria Day (CA)');
    expect(holidayOn(['CA'], 2027, 5, 24)).toBe('Victoria Day (CA)');
    expect(holidayOn(['IE'], 2026, 2, 2)).toBe("St Brigid's Day (IE)");
    expect(holidayOn(['DE'], 2026, 5, 14)).toBe('Christi Himmelfahrt (DE)');
    expect(holidayOn(['GB'], 2027, 3, 26)).toBe('Good Friday (GB)');
    expect(holidayOn(['IN'], 2027, 1, 26)).toBe('Republic Day (IN)');
    expect(holidayOn(['US', 'GB'], 2026, 12, 23)).toBeNull();
    // A national day again from 2026 only.
    expect(holidayOn(['IT'], 2025, 10, 4)).toBeNull();
    expect(holidayOn(['IT'], 2026, 10, 4)).toBe('San Francesco (IT)');
  });

  it('moves a weekend holiday the way each country does', () => {
    // 4 July 2026 is a Saturday: kept on Friday the 3rd.
    expect(holidaysOf('US', 2026).get('2026-07-03')).toBe('Independence Day (observed)');
    // Christmas 2027 is a Saturday and Boxing Day a Sunday: Monday and Tuesday.
    expect(holidaysOf('GB', 2027).get('2027-12-27')).toBe('Christmas Day (observed)');
    expect(holidaysOf('GB', 2027).get('2027-12-28')).toBe('Boxing Day (observed)');
    // Germany does not move them.
    expect(holidayOn(['DE'], 2027, 12, 27)).toBeNull();
  });

  it('skips a holiday when planning', () => {
    const schedule = ny({ holidays: ['US'] });
    // Thanksgiving morning: the next window is Friday.
    const at = nextSendTime(schedule, new Date('2026-11-26T13:00:00Z'));
    expect(at?.toISOString()).toBe('2026-11-27T14:00:00.000Z');
    expect(holidayAt(schedule, new Date('2026-11-26T15:00:00Z'))).toBe('Thanksgiving (US)');
  });
});

describe('layered windows', () => {
  it('adds a weekend window', () => {
    const schedule = ny({ windows: [{ days: [6], from: '10:00', to: '13:00' }] });
    // Friday 18:30 in New York: the next window is Saturday 10:00.
    const at = nextSendTime(schedule, new Date('2027-01-08T23:30:00Z'));
    expect(at?.toISOString()).toBe('2027-01-09T15:00:00.000Z');
    expect(windowCloses(schedule, at!).toISOString()).toBe('2027-01-09T18:00:00.000Z');
  });

  it('joins windows that overlap', () => {
    const schedule = ny({ windows: [{ days: [1], from: '07:00', to: '10:00' }] });
    // Monday 07:30 is inside the extra window, which runs on into the main one.
    const at = new Date('2027-01-11T12:30:00Z');
    expect(nextSendTime(schedule, at)?.toISOString()).toBe(at.toISOString());
    expect(windowCloses(schedule, at).toISOString()).toBe('2027-01-11T22:00:00.000Z');
  });

  it('runs a gap between two windows of a day', () => {
    const schedule = ny({
      from: '09:00',
      to: '11:00',
      windows: [{ days: [1, 2, 3, 4, 5], from: '14:00', to: '16:00' }],
    });
    // Monday 12:00 in New York waits for 14:00.
    const at = nextSendTime(schedule, new Date('2027-01-11T17:00:00Z'));
    expect(at?.toISOString()).toBe('2027-01-11T19:00:00.000Z');
  });

  it('refuses a window that ends before it starts', () => {
    expect(() => ny({ windows: [{ days: [1], from: '12:00', to: '10:00' }] })).toThrow();
  });
});

describe('first sends in the lead zone', () => {
  it('plans each lead in its own hours without pushing the others back', () => {
    const plan = planFirstSends({
      senders: [{ id: 's1', email: 'me@send.example' }],
      leads: [
        { id: 'tokyo', email: 'a@corp.example', custom: { timezone: 'Asia/Tokyo' }, location: '' },
        { id: 'nyc', email: 'b@corp.example', custom: {}, location: 'New York, NY' },
        { id: 'none', email: 'c@corp.example', custom: {}, location: '' },
      ],
      schedule: ny({ leadTimezone: true, gapMinutes: 10 }),
      options: optionsSchema.parse({ dailyLimit: 100 }),
      waiting: [],
      // Monday 10:00 in New York, which is midnight in Tokyo.
      now: new Date('2026-12-28T15:00:00Z'),
      providerFor: () => undefined,
    });
    expect(plan.ok).toBe(true);
    const at = Object.fromEntries(plan.sends.map((send) => [send.leadId, send.at.toISOString()]));
    // 09:00 on Tuesday in Tokyo.
    expect(at.tokyo).toBe('2026-12-29T00:00:00.000Z');
    expect(at.nyc).toBe('2026-12-28T15:00:00.000Z');
    // The lead without a zone uses New York and keeps the gap to the one before.
    expect(at.none).toBe('2026-12-28T15:10:00.000Z');
  });
});

describe('out-of-office return date', () => {
  const received = new Date('2026-12-24T10:00:00Z');
  const read = (text: string) => returnDate(text, received, 60);

  it('reads plain dates and fills in the year', () => {
    expect(read('I am out of the office until January 5th.')).toEqual({
      year: 2027,
      month: 1,
      day: 5,
    });
    expect(read('Thanks! I will be back on Monday, 4 January 2027.')).toEqual({
      year: 2027,
      month: 1,
      day: 4,
    });
    expect(read('Returning 13/01, with limited access to email.')).toEqual({
      year: 2027,
      month: 1,
      day: 13,
    });
  });

  it('reads "through" as the last day away', () => {
    expect(read('Away through 2027-01-03.')).toEqual({ year: 2027, month: 1, day: 4 });
  });

  it('ignores a date that could mean two days, or no date', () => {
    expect(read('I return on 05/01.')).toBeNull();
    expect(read('Back in touch soon, call 555-0100 for anything urgent.')).toBeNull();
  });

  it('ignores a date too far ahead and the quoted original', () => {
    expect(read('Back on 1 June 2027.')).toBeNull();
    expect(read('Out today.\n> We are back on January 7 with news')).toBeNull();
  });
});
