import { describe, expect, it, vi } from 'vitest';
import { optionsSchema, scheduleSchema } from './campaignConfig.js';
import { planFirstSends } from './firstSends.js';

// Hoisted above the imports by vitest.
vi.mock('../config/env.js', () => ({ env: { MIN_SEND_INTERVAL_MS: 1_000 } }));

const senders = [
  { id: 'a1', email: 'one@a.example' },
  { id: 'a2', email: 'two@a.example' },
  { id: 'a3', email: 'three@a.example' },
  { id: 'b1', email: 'one@b.example' },
];
const leads = Array.from({ length: 6 }, (_, index) => ({
  id: `lead${index}`,
  email: `person${index}@corp.example`,
}));
// Every day, all day, so only the rotation decides the order.
const schedule = scheduleSchema.parse({
  days: [0, 1, 2, 3, 4, 5, 6],
  from: '00:00',
  to: '23:59',
  gapMinutes: 0,
});
const plan = (
  options: object,
  list = senders,
  people = leads,
  providerFor: (email: string) => string | undefined = () => undefined,
) =>
  planFirstSends({
    senders: list,
    leads: people,
    schedule,
    options: optionsSchema.parse({ dailyLimit: 10_000, ...options }),
    waiting: [],
    now: new Date('2027-01-04T10:00:00Z'),
    providerFor,
  });
const who = (result: ReturnType<typeof plan>) => result.sends.map((send) => senders[send.slot]!.id);

describe('planFirstSends', () => {
  it('takes the mailboxes in turn', () => {
    expect(who(plan({}))).toEqual(['a1', 'a2', 'a3', 'b1', 'a1', 'a2']);
  });

  it('with spreadDomains, takes the domains in turn first', () => {
    // Domain a has three mailboxes and b one, yet each domain sends half.
    expect(who(plan({ spreadDomains: true }))).toEqual(['a1', 'b1', 'a2', 'b1', 'a3', 'b1']);
  });

  it('spreads domains inside the provider group when matchProvider is on', () => {
    const provider = (email: string) =>
      email.endsWith('@a.example') || email.startsWith('g') ? 'google' : 'other';
    const people = [
      { id: 'g1', email: 'g1@gmail.example' },
      { id: 'g2', email: 'g2@gmail.example' },
    ];
    // Only domain a is Google, so both Google leads stay on its mailboxes.
    const result = plan({ spreadDomains: true, matchProvider: true }, senders, people, provider);
    expect(who(result)).toEqual(['a1', 'a2']);
  });
});
