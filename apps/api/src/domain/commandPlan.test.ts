import { describe, expect, it } from 'vitest';
import { planWithRules, type CampaignFacts } from './commandPlan.js';
import { blockEntry, mappingProblem, readReason, readRow, suggestMapping } from './moveIn.js';

const id = (n: number) => `ckv3k2v0f000${n}abcdefghijkl`.slice(0, 25);
const campaigns: CampaignFacts[] = [
  { id: id(1), name: 'Spring outreach', status: 'ACTIVE', senders: ['sales@acme.com'] },
  { id: id(2), name: 'Autumn', status: 'ACTIVE', senders: ['hello@acme.com', 'sales@acme.com'] },
  { id: id(3), name: 'Winter', status: 'ACTIVE', senders: ['hello@acme.com'] },
  { id: id(4), name: 'Old sales push', status: 'PAUSED', senders: ['sales@acme.com'] },
  { id: id(5), name: 'Next draft', status: 'DRAFT', senders: ['sales@acme.com'] },
];

describe('command rules', () => {
  it('pauses every active campaign sending from a mailbox, and says what it left alone', () => {
    const plan = planWithRules('Pause every campaign sending from sales@', campaigns)!;
    expect(plan.steps.map((step) => step.input.campaignId)).toEqual([id(1), id(2)]);
    expect(plan.steps.every((step) => step.action === 'pause_campaign' && !step.sends)).toBe(true);
    expect(plan.note).toContain('2 matching campaigns are not active');
  });

  it('marks steps that send, so the screen can warn', () => {
    const plan = planWithRules('resume the campaign called "Old sales"', campaigns)!;
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]).toMatchObject({ action: 'resume_campaign', sends: true });
    const launch = planWithRules('launch all campaigns', campaigns)!;
    expect(launch.steps.map((step) => step.input.campaignId)).toEqual([id(5)]);
  });

  it('plans nothing when no campaign matches', () => {
    const plan = planWithRules('pause the campaign called Nothing', campaigns)!;
    expect(plan.steps).toEqual([]);
    expect(plan.note).toContain('No active campaign matches');
  });

  it('blocks only real domains and addresses', () => {
    const plan = planWithRules(
      'Block acme.com, @Spam.org and bad@example.org and nonsense',
      campaigns,
    )!;
    expect(plan.steps[0]!.input).toEqual({ entries: ['acme.com', 'spam.org', 'bad@example.org'] });
    expect(planWithRules('block nonsense', campaigns)).toBeNull();
  });

  it('creates a draft campaign by name', () => {
    const plan = planWithRules('Create a campaign called Autumn follow-up', campaigns)!;
    expect(plan.steps[0]).toMatchObject({
      action: 'create_campaign',
      input: { name: 'Autumn follow-up' },
    });
  });

  it('leaves what it does not understand to the AI planner', () => {
    expect(planWithRules('pause campaigns', campaigns)).toBeNull();
    expect(planWithRules('what is my reply rate', campaigns)).toBeNull();
  });
});

describe('move-in mapping', () => {
  it('guesses columns from other tools and keeps the rest as custom fields', () => {
    const mapping = suggestMapping('leads', [
      'Email Address',
      'First Name',
      'Job Title',
      'Segment',
    ]);
    expect(mapping).toEqual({
      'Email Address': 'email',
      'First Name': 'firstName',
      'Job Title': 'title',
      Segment: 'custom',
    });
    expect(suggestMapping('blocklist', ['Domain', 'Added by'])).toEqual({
      Domain: 'value',
      'Added by': 'skip',
    });
  });

  it('refuses a mapping without the needed column or with one field twice', () => {
    expect(mappingProblem('leads', { A: 'firstName' })).toMatch(/email/);
    expect(mappingProblem('leads', { A: 'email', B: 'email' })).toMatch(/one column/);
    expect(mappingProblem('leads', { A: 'email', B: 'salary' })).toMatch(/not a field/);
    expect(mappingProblem('suppressions', { A: 'email', B: 'reason' })).toBeNull();
  });

  it('reads reasons, entries and rows', () => {
    expect(readReason('Hard bounce')).toBe('BOUNCE');
    expect(readReason('marked as spam')).toBe('COMPLAINT');
    expect(readReason('Unsubscribed')).toBe('UNSUBSCRIBE');
    expect(readReason('')).toBe('MANUAL');
    expect(blockEntry(' @Acme.COM ')).toBe('acme.com');
    expect(blockEntry('a@b.co')).toBe('a@b.co');
    expect(blockEntry('hello world')).toBeNull();
    expect(
      readRow(
        'leads',
        { E: 'email', S: 'custom', X: 'skip' },
        { E: ' a@b.co ', S: 'VIP', X: 'no' },
      ),
    ).toEqual({ email: 'a@b.co', custom: { S: 'VIP' } });
  });
});
