import { describe, expect, it } from 'vitest';
import { explainFailure, smtpCodeIn } from './failureExplain.js';
import { missingVariables } from './personalize.js';

describe('explainFailure', () => {
  it('reads the SMTP code out of an error message, but not a port', () => {
    expect(
      smtpCodeIn("Can't send mail - all recipients were rejected: 550 5.1.1 User unknown"),
    ).toBe(550);
    expect(smtpCodeIn('connect ECONNREFUSED 127.0.0.1:587')).toBe(0);
    expect(smtpCodeIn('421 4.7.0 Try again later')).toBe(421);
  });

  it.each([
    ['550 5.1.1 <a@b.example>: User unknown', 0, /does not exist/],
    ['Invalid login: 535 5.7.8 Username and Password not accepted', 0, /refused the mailbox login/],
    ['550 5.7.1 Message rejected as spam', 0, /spam/],
    [
      '550 5.7.26 Unauthenticated email from example.com is not accepted due to DMARC',
      0,
      /SPF, DKIM or DMARC/,
    ],
    ['452 4.2.2 The email account is over quota', 0, /mailbox is full/],
    ['connect ECONNREFUSED 127.0.0.1:587', 0, /could not reach the SMTP server/],
    ['getaddrinfo ENOTFOUND smtp.nowhere.example', 0, /server name could not be found/],
    ['421 4.7.0 Try again later, closing connection', 0, /slow down or try later/],
    ['Something odd', 554, /refused the email for good/],
    [
      'Delivery outcome unknown after a worker crash. Not resent, to avoid a duplicate email.',
      0,
      /cannot tell if it arrived/,
    ],
  ])('%s', (text, code, summary) => {
    const explanation = explainFailure(text, code);
    expect(explanation?.summary).toMatch(summary);
    expect(explanation?.nextStep.length).toBeGreaterThan(10);
  });

  it('leaves our own plain skip reasons alone', () => {
    expect(explainFailure('Skipped: corp.example is on the blocklist.')).toBeNull();
    expect(explainFailure(null)).toBeNull();
  });
});

describe('missingVariables', () => {
  const lead = {
    email: 'a@b.example',
    firstName: 'Ada',
    lastName: '',
    company: '',
    title: '',
    location: '',
    phone: '',
    website: '',
    linkedin: '',
    custom: { Plan: 'Pro' },
  };

  it('names variables that would render empty without a fallback', () => {
    expect(
      missingVariables(
        'Hi {{firstName}} at {{ company }}, {{title|friend}} {{plan}} {{nope}}',
        lead,
      ),
    ).toEqual(['company', 'nope']);
  });
});
