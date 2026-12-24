import type { DnsState } from './mailDns.js';

/** Measured counts of the last 30 days, for one mailbox or every mailbox of a domain. */
export interface MailCounts {
  /** Emails that reached an end: accepted by the mail server, or failed for good. */
  attempted: number;
  /** Emails the mail server accepted. A later bounce message does not change this. */
  sent: number;
  /** Emails that bounced, at send time or by a bounce message later. */
  bounced: number;
  /** Emails that failed for good for another reason than a bad address. */
  failed: number;
  /** Recipients of these emails who reported them as spam. */
  complaints: number;
  /** Sent emails to people (no tests or placement checks), and how many got a reply. */
  sentToPeople: number;
  replied: number;
}

export interface ScorePart {
  key: 'bounces' | 'errors' | 'complaints' | 'replies' | 'reading' | 'spf' | 'dkim' | 'dmarc';
  label: string;
  /** What was measured, in words. */
  value: string;
  /** Points this part takes off 100. */
  lost: number;
  note: string;
}

export interface HealthScore {
  /** Null when too few emails were sent to judge. The parts still show what was measured. */
  score: number | null;
  /** Emails the score is based on. */
  sample: number;
  parts: ScorePart[];
}

/** Below this many attempts in 30 days, one bounce would swing the score too much. */
export const MIN_SAMPLE = 20;
/** No reply to this many emails sent to people is a sign that they land in spam. */
const SILENT_AFTER = 50;

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const shown = (value: number) => `${value < 10 ? value.toFixed(1) : value.toFixed(0)}%`;

/**
 * The parts of a health score, each with the points it takes off. Every
 * number comes from counts SupMail stored; the weights are fixed here so the
 * score means the same thing for every mailbox:
 *  - bounces: 5 points per percent, at most 50 (10% bounces is a broken list);
 *  - send errors: 2.5 points per percent, at most 25;
 *  - spam reports: 10 points per 0.1% of sent, at most 40 (Google asks for under 0.3%);
 *  - replies: 10 points when 50 or more emails to people got no reply at all;
 *  - reading replies: 5 points while IMAP fails, because replies then do not stop follow-ups.
 */
export function mailParts(counts: MailCounts, readError: string | null): ScorePart[] {
  const bounceRate = pct(counts.bounced, counts.attempted);
  const errorRate = pct(counts.failed, counts.attempted);
  const complaintRate = pct(counts.complaints, counts.sent);
  const replyRate = pct(counts.replied, counts.sentToPeople);
  const silent = counts.sentToPeople >= SILENT_AFTER && counts.replied === 0;
  return [
    {
      key: 'bounces',
      label: 'Bounces',
      value: `${counts.bounced} of ${counts.attempted} (${shown(bounceRate)})`,
      lost: Math.min(50, Math.round(bounceRate * 5)),
      note: 'Check addresses before you send, and remove those that bounced.',
    },
    {
      key: 'errors',
      label: 'Send errors',
      value: `${counts.failed} of ${counts.attempted} (${shown(errorRate)})`,
      lost: Math.min(25, Math.round(errorRate * 2.5)),
      note: 'Open a failed email to see what the mail server answered.',
    },
    {
      key: 'complaints',
      label: 'Spam reports',
      value: `${counts.complaints} of ${counts.sent} (${shown(complaintRate)})`,
      lost: Math.min(40, Math.round(complaintRate * 100)),
      note: 'Send fewer emails to people who did not expect them.',
    },
    {
      key: 'replies',
      label: 'Replies',
      value: `${counts.replied} of ${counts.sentToPeople} (${shown(replyRate)})`,
      lost: silent ? 10 : 0,
      note: silent
        ? `No reply to ${counts.sentToPeople} emails. Run an inbox placement test.`
        : 'Replies show that people get your emails.',
    },
    {
      key: 'reading',
      label: 'Reading replies',
      value: readError ? 'Failing' : 'Working',
      lost: readError ? 5 : 0,
      note: readError ?? 'Replies stop the follow-ups of a lead.',
    },
  ];
}

const total = (parts: ScorePart[]) => parts.reduce((sum, part) => sum + part.lost, 0);

export function healthScore(counts: MailCounts, readError: string | null): HealthScore {
  const parts = mailParts(counts, readError);
  const sample = counts.attempted;
  if (sample < MIN_SAMPLE) return { score: null, sample, parts };
  return { score: Math.max(0, 100 - total(parts)), sample, parts };
}

const DNS_LOST: Record<'spf' | 'dkim' | 'dmarc', Record<DnsState, number>> = {
  spf: { pass: 0, warn: 5, fail: 20 },
  dkim: { pass: 0, warn: 5, fail: 20 },
  dmarc: { pass: 0, warn: 5, fail: 15 },
};
const DNS_WORD: Record<DnsState, string> = { pass: 'Set up', warn: 'Weak', fail: 'Missing' };

/**
 * A sending domain: its DNS records, plus the measured parts of all its
 * mailboxes. With too few emails it is scored on its records alone, and the
 * measured parts say they are not counted yet.
 */
export function domainScore(
  records: Record<'spf' | 'dkim' | 'dmarc', { state: DnsState; message: string }>,
  counts: MailCounts,
): HealthScore {
  const dns = (['spf', 'dkim', 'dmarc'] as const).map((key): ScorePart => ({
    key,
    label: key.toUpperCase(),
    value: DNS_WORD[records[key].state],
    lost: DNS_LOST[key][records[key].state],
    note: records[key].message,
  }));
  // Reading replies belongs to one mailbox, not to the domain.
  const measured = mailParts(counts, null).filter((part) => part.key !== 'reading');
  const counted = counts.attempted >= MIN_SAMPLE;
  const parts = [
    ...dns,
    ...(counted
      ? measured
      : measured.map((part) => ({
          ...part,
          lost: 0,
          note: `Not counted yet: fewer than ${MIN_SAMPLE} emails in 30 days.`,
        }))),
  ];
  return { score: Math.max(0, 100 - total(parts)), sample: counts.attempted, parts };
}
