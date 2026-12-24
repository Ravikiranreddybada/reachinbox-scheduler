import { describe, expect, it } from 'vitest';
import { composeBody, quoteLine } from './campaignBody.js';

const lead = {
  email: 'ana@corp.example',
  firstName: 'Ana',
  lastName: '',
  company: '<b>Evil</b>',
  title: '',
  location: '',
  phone: '',
  website: '',
  linkedin: '',
  custom: { sender_name: 'Not me' },
};
const sender = { email: 'sam@supmail.example', displayName: 'Sam Lee' };

describe('composeBody', () => {
  it('adds the signature with sender and lead variables, escaping lead data', () => {
    const body = composeBody({
      template: '<p>Hi {{firstName}}</p>',
      lead,
      seed: 's',
      sender,
      signature: '<p>{{sender_name}} ({{sender_first_name}}) for {{company}}</p>',
      quote: null,
      timezone: 'UTC',
    });
    // A lead column named like a sender variable does not win in the signature.
    expect(body).toBe(
      '<p>Hi Ana</p><br /><div><p>Sam Lee (Sam) for &lt;b&gt;Evil&lt;/b&gt;</p></div>',
    );
  });

  it('quotes the earlier email under a header line in the campaign time zone', () => {
    const quote = {
      body: '<p>First</p>',
      sentAt: new Date('2026-12-23T23:30:00Z'),
      from: { email: 'sam@supmail.example', displayName: null },
    };
    expect(quoteLine(quote, 'Asia/Kolkata')).toBe(
      'On 24 Dec 2026, 05:00, sam@supmail.example wrote:',
    );
    const body = composeBody({
      template: '<p>Two</p>',
      lead,
      seed: 's',
      sender,
      signature: null,
      quote,
      timezone: 'UTC',
    });
    expect(body).toContain(
      '<blockquote style="margin-left:8px;padding-left:8px"><p>First</p></blockquote>',
    );
  });
});
