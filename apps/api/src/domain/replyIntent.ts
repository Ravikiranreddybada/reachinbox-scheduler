/** Fields of a received message that the rules need. */
export interface ReplySignals {
  from: string;
  subject: string;
  text: string;
  /** Lower-case header names. */
  headers: Map<string, string>;
}

const DAEMON = /^(mailer-daemon|postmaster|mail-daemon)@/i;
const AUTO_SUBJECT =
  /^\s*(re:\s*)?(automatic reply|auto(matic)?[- ]?(reply|response)|out of (the )?office|abwesenheit|réponse automatique)/i;

/** A spam report from a mailbox provider's feedback loop (RFC 5965, ARF). */
export function isComplaint({ headers, text }: ReplySignals): boolean {
  const type = headers.get('content-type') ?? '';
  return (
    /multipart\/report/i.test(type) &&
    (/report-type\s*=\s*"?feedback-report/i.test(type) || /^Feedback-Type:\s*abuse/im.test(text))
  );
}

export function isBounce({ from, headers }: ReplySignals): boolean {
  const type = headers.get('content-type') ?? '';
  return DAEMON.test(from) || /multipart\/report.*delivery-status/is.test(type);
}

/** Out-of-office and robot mail, by RFC 3834 headers first and by subject second. */
export function isAutomatic({ subject, headers }: ReplySignals): boolean {
  const auto = headers.get('auto-submitted')?.trim().toLowerCase();
  if (auto && auto !== 'no') return true;
  if (headers.has('x-autoreply') || headers.has('x-autorespond')) return true;
  if (/^(bulk|junk|auto_reply)$/i.test(headers.get('precedence')?.trim() ?? '')) return true;
  return AUTO_SUBJECT.test(subject);
}

/** Drops the quoted original, so its words do not decide the tag. */
export function newText(text: string): string {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex(
    (line) =>
      /^\s*>/.test(line) ||
      /^\s*On .{5,200}wrote:\s*$/.test(line) ||
      /^\s*-{2,}\s*Original Message/i.test(line) ||
      /^\s*From:\s.+@/i.test(line),
  );
  return (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim();
}

const NEGATIVE =
  /\b(not interested|no thanks|no thank you|unsubscribe|remove me|stop (emailing|contacting)|don'?t (contact|email)|do not (contact|email)|not a (good )?fit|not looking|no longer)\b/i;
const MEETING =
  /\b((book|schedule|set up|arrange)\w* (a |the )?(call|meeting|demo|time)|calendar invite|calendly|let'?s meet|invite accepted)\b/i;
const POSITIVE =
  /\b(interested|sounds (good|great|interesting)|tell me more|more (info|information|details)|learn more|send (me |over )?(the |more |some )?(details|info|pricing|deck)|how much|pricing|happy to (chat|talk)|let'?s (talk|chat|connect))\b/i;

const OPPORTUNITY_TAGS = ['Interested', 'Meeting Booked', 'Meeting Completed'];

/**
 * Only a positive tag counts as an opportunity. The workspace chooses its
 * positive tags (settings.positiveTags); "Lead" and "Not Interested" are not by default.
 */
export const isOpportunityTag = (
  tag: string | null,
  positive: readonly string[] = OPPORTUNITY_TAGS,
): boolean => tag !== null && positive.some((item) => item.toLowerCase() === tag.toLowerCase());

/** Simple word rules, not AI. A negative always wins, and an unclear reply gets no tag. */
export function suggestTag(text: string): 'Interested' | 'Meeting Booked' | null {
  const fresh = newText(text);
  if (NEGATIVE.test(fresh)) return null;
  if (MEETING.test(fresh)) return 'Meeting Booked';
  return POSITIVE.test(fresh) ? 'Interested' : null;
}
