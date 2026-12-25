import { describe, expect, it } from 'vitest';
import { describeFilters, parseLeadQuery } from './leadQuery.js';

describe('parseLeadQuery', () => {
  it('reads roles, a place and what the lead did', () => {
    expect(parseLeadQuery('CTOs and founders in Berlin who opened')).toEqual({
      title: 'CTO, Founder',
      location: 'Berlin',
      engagement: 'opened',
    });
  });

  it('reads a company, a domain and contact state', () => {
    expect(parseLeadQuery('people at Acme Labs not contacted')).toEqual({
      company: 'Acme Labs',
      contacted: 'false',
    });
    expect(parseLeadQuery('leads at acme.io with linkedin')).toEqual({
      domain: 'acme.io',
      hasLinkedin: 'true',
    });
  });

  it('keeps other words for full-text search', () => {
    expect(parseLeadQuery('head of sales fintech payroll')).toEqual({
      title: 'Head of Sales',
      text: 'fintech payroll',
    });
  });

  it('describes the filters in plain words', () => {
    expect(describeFilters({ title: 'CTO', engagement: 'replied', contacted: 'false' })).toEqual([
      'Title: CTO',
      'Not contacted',
      'Replied',
    ]);
  });
});
