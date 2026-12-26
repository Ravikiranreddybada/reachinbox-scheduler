import { describe, expect, it } from 'vitest';
import {
  asksToStop,
  isAutomatic,
  isBounce,
  newText,
  isOpportunityTag,
  suggestTag,
} from './replyIntent.js';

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
    ['Can we schedule a call on Friday?', 'Interested'],
    ['Could we book a demo next week?', 'Interested'],
    ['I booked a call for Friday', 'Meeting Booked'],
    ['Invite accepted, see you then', 'Meeting Booked'],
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

describe('asksToStop', () => {
  it.each([
    'Please remove me from your list',
    'Remove me from the email list',
    'unsubscribe',
    'Stop emailing me.',
    'Please don\u2019t contact me again',
    'Delete my data',
    'Take me off this list',
    'No more emails please',
    'How did you get my address? Unsubscribe',
    'Please opt-out',
    'Unsubscribe from this list please',
    'Remove us from your list',
    'Stop sending me emails',
    'Please remove this email from your list',
    'Can you remove me from your list?',
    'I would like to be removed',
  ])('blocks on %j', (text) => expect(asksToStop(text)).toBe(true));
  it.each([
    'Not interested, thanks',
    'We are no longer looking',
    'Not a good fit right now',
    'Take me through the pricing',
    'How do your customers unsubscribe?',
    "Please don't remove me, I am interested",
    'Sounds good, tell me more',
    'Interested. Can we opt out after a month?',
    'Sure, send details.\n\nTo unsubscribe from our newsletter click here',
    'Sure, send details.\n-- \nAnn\nunsubscribe',
    'Yes please!\n\nFrom: Ann Lee\nSent: Monday\nSubject: Hi\n\nUnsubscribe',
    'Can people opt out of your tool?',
  ])('does not block on %j', (text) => expect(asksToStop(text)).toBe(false));
  it('ignores the unsubscribe line in our own quoted email', () => {
    const text = 'Sounds good!\n\nOn Mon, 1 Jan 2026, Ann <a@b.co> wrote:\n> Hi\n> Unsubscribe';
    expect(asksToStop(text)).toBe(false);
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
