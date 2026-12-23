import { describe, expect, it } from 'vitest';
import { isAutomatic, isBounce, newText, isOpportunityTag, suggestTag } from './replyIntent.js';

const mail = (value: { from?: string; subject?: string; headers?: Record<string, string> }) => ({
  from: 'a@b.co',
  subject: 'Re: Hi',
  text: '',
  ...value,
  headers: new Map(Object.entries(value.headers ?? {})),
});

describe('reply rules', () => {
  it.each([
    ['Sounds good, tell me more', 'Interested'],
    ['Can we schedule a call on Friday?', 'Meeting Booked'],
    ['Not interested, thanks', null],
    ['We are no longer interested in this', null],
    ['Who is this?', null],
  ])('tags %j as %s', (text, tag) => expect(suggestTag(text)).toBe(tag));

  it('ignores words in the quoted original', () => {
    const text = 'Who is this?\n\nOn Mon, 1 Jan 2026, Ann <a@b.co> wrote:\n> Interested in a demo?';
    expect(newText(text)).toBe('Who is this?');
    expect(suggestTag(text)).toBeNull();
  });
  it('finds automatic replies by header and by subject', () => {
    expect(isAutomatic(mail({ headers: { 'auto-submitted': 'auto-replied' } }))).toBe(true);
    expect(isAutomatic(mail({ headers: { 'auto-submitted': 'no' } }))).toBe(false);
    expect(isAutomatic(mail({ subject: 'Automatic reply: Hi' }))).toBe(true);
    expect(isAutomatic(mail({}))).toBe(false);
  });
  it('finds bounces', () => {
    expect(isBounce(mail({ from: 'MAILER-DAEMON@mx.example' }))).toBe(true);
    expect(isBounce(mail({}))).toBe(false);
  });
});

describe('isOpportunityTag', () => {
  it.each([
    ['Interested', true],
    ['Meeting Booked', true],
    ['Lead', false],
    ['Not Interested', false],
    ['Out of Office', false],
    [null, false],
  ])('%s counts: %s', (tag, expected) => {
    expect(isOpportunityTag(tag)).toBe(expected);
  });
});
