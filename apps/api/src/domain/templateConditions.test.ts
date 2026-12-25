import { describe, expect, it } from 'vitest';
import { missingVariables, renderBody, renderSubject, templateProblems } from './personalize.js';

const lead = {
  email: 'ana@acme.io',
  firstName: 'Ana',
  lastName: '',
  company: 'Acme',
  title: '',
  location: '',
  phone: '',
  website: '',
  linkedin: '',
  custom: { plan: 'pro' },
};

describe('template conditions', () => {
  it('keeps the block whose condition is true', () => {
    const body = 'Hi{% if company %} from {{company}}{% else %} there{% endif %}!';
    expect(renderBody(body, lead)).toBe('Hi from Acme!');
    expect(renderBody(body, { ...lead, company: '' })).toBe('Hi there!');
  });

  it('supports not, nesting and custom columns', () => {
    const body =
      '{% if not title %}No title.{% endif %}{% if plan %} Plan{% if company %} at {{company}}{% endif %}.{% endif %}';
    expect(renderBody(body, lead)).toBe('No title. Plan at Acme.');
    expect(renderSubject('{% if title %}{{title}}{% else %}Hello{% endif %}', lead)).toBe('Hello');
  });

  it('counts only variables in blocks that are kept', () => {
    expect(missingVariables('{% if title %}{{title}}{% endif %}', lead)).toEqual([]);
    expect(missingVariables('{% if company %}{{title}}{% endif %}', lead)).toEqual(['title']);
  });

  it('names broken tags', () => {
    expect(templateProblems('{% if company %}x{% endif %}')).toEqual([]);
    expect(templateProblems('{% if company %}x')[0]).toMatch(/not closed/);
    expect(templateProblems('x{% endif %}')[0]).toMatch(/no \{% if %\}/);
    expect(templateProblems('{% if a %}{% else %}{% else %}{% endif %}')[0]).toMatch(/two/);
    expect(templateProblems('{% for x %}')[0]).toMatch(/not a tag/);
  });
});
