import { describe, expect, it } from 'vitest';
import { draftProblems, emailHtml, placeholdersIn, waitDaysOf } from './draftCheck.js';
import { renderBody } from './personalize.js';

const email = (change = {}) => ({
  subject: 'Invoices at {{company|your company}}',
  paragraphs: ['Hi {{firstName|there}},', 'Do you still send invoices by hand?'],
  waitDays: 0,
  ...change,
});

describe('draftProblems', () => {
  it('accepts a clean email', () => {
    expect(draftProblems([email()])).toEqual([]);
  });

  it.each([
    [{ subject: '' }, /no subject/],
    [{ paragraphs: [] }, /no text/],
    [{ paragraphs: ['We work with [customer name].'] }, /placeholder \[customer name\]/],
    [{ paragraphs: ['Hi {{nickname}}'] }, /\{\{nickname\}\} is not a lead field/],
    [{ paragraphs: ['{% if company %}Hi'] }, /not closed/],
    [{ paragraphs: ['word '.repeat(200)] }, /200 words/],
  ])('finds the mistake in %j', (change, problem) => {
    expect(draftProblems([email(change)]).join(' ')).toMatch(problem);
  });

  it('lets a follow-up have no subject', () => {
    expect(draftProblems([email(), email({ subject: '' })])).toEqual([]);
  });
});

describe('placeholdersIn', () => {
  it('finds words in brackets once, and not footnotes', () => {
    expect(placeholdersIn('[your name] and [your name], see [1]')).toEqual(['[your name]']);
  });
});

describe('waitDaysOf', () => {
  it.each([
    [9, 0, 0],
    [2.4, 1, 2],
    [0, 1, 3],
    [500, 1, 30],
    [Number.NaN, 1, 3],
  ])('makes %d days at place %d into %d', (waitDays, index, days) => {
    expect(waitDaysOf(email({ waitDays }), index)).toBe(days);
  });
});

describe('emailHtml', () => {
  const lead = {
    email: 'maya@example.com',
    firstName: 'Maya',
    lastName: '',
    company: '',
    title: '',
    location: '',
    phone: '',
    website: '',
    linkedin: '',
  };

  it('puts an approved first line after the greeting, and nothing without one', () => {
    const html = emailHtml(email(), true);
    expect(renderBody(html, { ...lead, custom: { first_line: 'I read your guide.' } })).toBe(
      '<p>Hi Maya,</p><p>I read your guide. Do you still send invoices by hand?</p>',
    );
    expect(renderBody(html, { ...lead, custom: {} })).toBe(
      '<p>Hi Maya,</p><p>Do you still send invoices by hand?</p>',
    );
  });

  it('writes text from the model as text, not as HTML', () => {
    expect(emailHtml(email({ paragraphs: ['<img src=x onerror=1>'] }))).toBe(
      '<p>&lt;img src=x onerror=1&gt;</p>',
    );
  });
});
