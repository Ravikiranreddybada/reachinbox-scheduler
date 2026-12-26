import { describe, expect, it } from 'vitest';
import { checkContent, plainText, preview } from './content';
import { dateInZone, endOfDay, startOfDay } from './dates';
import { mapColumns, toLeadRows } from './leadCsv';

const failed = (subject: string, html: string) =>
  checkContent(subject, html)
    .checks.filter((check) => !check.ok)
    .map((check) => check.label);

describe('checkContent', () => {
  it('accepts a short personal email', () => {
    const body = `<p>Hi {{firstName}},</p><p>${'word '.repeat(30)}</p>`;
    expect(checkContent('Question for you', body).score).toBe(100);
  });
  it('names each problem with the points it costs', () => {
    const body = '<p>Click here to win cash</p>' + '<a href="https://bit.ly/x">x</a>'.repeat(3);
    expect(failed('BUY THIS NOW!!', body)).toEqual([
      'Calm subject',
      'Good length',
      'Personal',
      'Few links',
      'No link shorteners',
      'No pushy words',
    ]);
    expect(checkContent('BUY THIS NOW!!', body).score).toBe(40);
  });
  it('takes points for placeholders and broken conditions', () => {
    const body = `<p>Hi {{firstName}}, [your offer] {% if company %}x</p><p>${'word '.repeat(30)}</p>`;
    const result = checkContent('Question', body);
    expect(result.score).toBe(70);
    expect(result.checks.find((check) => check.label === 'Conditions are closed')?.tip).toMatch(
      /not closed/,
    );
  });
  it('turns HTML into plain text', () => {
    expect(plainText('<p>A &amp; B</p><p>C<br>D</p>')).toBe('A & B C D');
  });
});

describe('preview', () => {
  const lead = { firstName: 'Ana', company: '', custom: { Plan: '<b>' } };
  it('fills values, uses the fallback for an empty one, and escapes HTML', () => {
    expect(preview('Hi {{firstName}} at {{company|your team}}', lead)).toBe('Hi Ana at your team');
    expect(preview('{{plan}}', lead, true)).toBe('&lt;b&gt;');
    expect(preview('{{unknown}}!', lead)).toBe('!');
  });
  it('keeps only the blocks whose condition is true', () => {
    const text =
      'Hi{% if company %} at {{company}}{% else %} there{% endif %}{% if not title %}!{% endif %}';
    expect(preview(text, lead)).toBe('Hi there!');
    expect(preview(text, { ...lead, company: 'Acme' })).toBe('Hi at Acme!');
  });
});

describe('lead CSV', () => {
  it('finds the columns by common names and keeps the others as custom fields', () => {
    const map = mapColumns(['E-mail Address', 'First Name', 'Organisation', 'Plan']);
    expect(map).toEqual({
      'E-mail Address': 'email',
      'First Name': 'firstName',
      Organisation: 'company',
      Plan: 'custom',
    });
    const rows = [{ 'E-mail Address': 'a@b.co', 'First Name': 'A', Organisation: 'B', Plan: 'x' }];
    expect(toLeadRows(rows, map)).toEqual([
      { email: 'a@b.co', firstName: 'A', company: 'B', custom: { Plan: 'x' } },
    ]);
  });
});

describe('dates in a time zone', () => {
  it('uses the start and the end of that day in the chosen zone', () => {
    expect(startOfDay('2026-12-24', 'Asia/Kolkata')).toBe('2026-12-23T18:30:00.000Z');
    expect(endOfDay('2026-12-24', 'UTC')).toBe('2026-12-24T23:59:59.999Z');
    expect(startOfDay('2026-07-01', 'America/New_York')).toBe('2026-07-01T04:00:00.000Z');
    expect(dateInZone('2026-12-23T18:30:00.000Z', 'Asia/Kolkata')).toBe('2026-12-24');
  });
});

describe('an empty email', () => {
  it('scores 0', () => expect(checkContent('', '<p><br></p>').score).toBe(0));
});
