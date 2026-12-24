import { describe, expect, it } from 'vitest';
import { domainScore, healthScore, type MailCounts, MIN_SAMPLE } from './healthScore.js';

const counts = (change: Partial<MailCounts> = {}): MailCounts => ({
  attempted: 200,
  sent: 200,
  bounced: 0,
  failed: 0,
  complaints: 0,
  sentToPeople: 200,
  replied: 10,
  ...change,
});
const lost = (score: ReturnType<typeof healthScore>, key: string) =>
  score.parts.find((part) => part.key === key)!.lost;
const pass = { state: 'pass' as const, message: 'ok' };

describe('healthScore', () => {
  it('gives 100 to a clean mailbox and shows every part', () => {
    const score = healthScore(counts(), null);
    expect(score.score).toBe(100);
    expect(score.parts.map((part) => part.key)).toEqual([
      'bounces',
      'errors',
      'complaints',
      'replies',
      'reading',
    ]);
  });

  it('has no score without enough emails, but keeps the measured parts', () => {
    const none = counts({ attempted: 0, sent: 0, sentToPeople: 0, replied: 0 });
    expect(healthScore(none, null).score).toBeNull();
    const few = healthScore(counts({ attempted: MIN_SAMPLE - 1, sent: 19, bounced: 5 }), null);
    expect(few.score).toBeNull();
    expect(few.parts[0]!.value).toBe('5 of 19 (26%)');
  });

  it('takes 5 points per percent of bounces, at most 50', () => {
    expect(lost(healthScore(counts({ bounced: 4 }), null), 'bounces')).toBe(10);
    expect(lost(healthScore(counts({ bounced: 100 }), null), 'bounces')).toBe(50);
  });

  it('counts spam reports against what was sent', () => {
    // 1 of 1000 is 0.1%: 10 points.
    const thousand = counts({ attempted: 1000, sent: 1000, complaints: 1 });
    expect(lost(healthScore(thousand, null), 'complaints')).toBe(10);
    expect(lost(healthScore(counts({ complaints: 50 }), null), 'complaints')).toBe(40);
  });

  it('marks a mailbox that never gets a reply, but only after 50 emails to people', () => {
    expect(lost(healthScore(counts({ replied: 0 }), null), 'replies')).toBe(10);
    expect(lost(healthScore(counts({ replied: 0, sentToPeople: 49 }), null), 'replies')).toBe(0);
  });

  it('takes points while replies cannot be read, and never goes under 0', () => {
    expect(lost(healthScore(counts(), 'Login failed'), 'reading')).toBe(5);
    const worst = healthScore(
      counts({ bounced: 100, failed: 100, complaints: 100, replied: 0 }),
      'Login failed',
    );
    expect(worst.score).toBe(0);
  });
});

describe('domainScore', () => {
  it('scores on DNS records alone when the domain sent too little', () => {
    const score = domainScore(
      {
        spf: pass,
        dkim: { state: 'fail', message: 'none' },
        dmarc: { state: 'warn', message: 'p=none' },
      },
      counts({ attempted: 3, sent: 3, bounced: 3 }),
    );
    expect(score.score).toBe(75);
    expect(score.parts.find((part) => part.key === 'bounces')!.lost).toBe(0);
    expect(score.parts.some((part) => part.key === 'reading')).toBe(false);
  });

  it('adds the measured parts once there is enough mail', () => {
    const score = domainScore({ spf: pass, dkim: pass, dmarc: pass }, counts({ bounced: 4 }));
    expect(score.score).toBe(90);
  });
});
