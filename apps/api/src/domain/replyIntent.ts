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
    (line, index) =>
      /^\s*>/.test(line) ||
      /^\s*On .{5,200}wrote:\s*$/.test(line) ||
      /^\s*-{2,}\s*Original Message/i.test(line) ||
      /^\s*From:\s.+@/i.test(line) ||
      // Outlook quotes a header block, and its From line may have no address.
      (/^\s*From:\s/i.test(line) && /^\s*(Sent|Date):\s/i.test(lines[index + 1] ?? '')),
  );
  return (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim();
}

const NEGATIVE =
  /\b(not interested|no thanks|no thank you|unsubscribe|remove me|stop (emailing|contacting)|don'?t (contact|email)|do not (contact|email)|not a (good )?fit|not looking|no longer)\b/i;
/** Orders that name the person or their address. Clear anywhere in a sentence. */
const STOP_ORDER =
  /\b((remove|delete) (me|us)|take (me|us) off|(remove|delete) (my|our|this) (e-?mail|address|details|data|contact)|stop (e-?mailing|contacting|messaging|mailing|sending)|(don'?t|do not|never) (contact|e-?mail|message|write to) (me|us)|no more (e-?mails|messages)|unsubscribe (me|us|this)|opt (me|us) out|(want|like|wish|ask) to (unsubscribe|opt[- ]?out|be (removed|unsubscribed)))\b/i;
/** "Unsubscribe" and "opt out" are also common in footers, so alone they must be the whole sentence. */
const STOP_ALONE =
  /^\W*((hi|hello|hey|thanks|thank you|no|sorry)\W+)?((please|kindly)\s+)?(unsubscribe|opt[- ]?out)(\s+(please|now|thanks|thank you|immediately|(from|of) (this|your|the|all|these|any)( \w+){0,3}))*\W*$/i;
const NEGATED = /\b(don'?t|do not|no need to)\s+(unsubscribe|remove|delete|opt|stop)\b/i;
/** "If you want to unsubscribe, ..." and "To unsubscribe, click ..." are footer text. */
const FOOTER = /^\W*(if you|to (unsubscribe|opt)|click|you (can|may|are|received))\b/i;
/** A question is an order only when it asks us to act: "Can you remove me?" */
const ASKS_US = /\b(can|could|will|would) you( please)?\b/i;

/** True when the person's own new words clearly ask for no more email. "Not interested" is not enough. */
export function asksToStop(text: string): boolean {
  const own = newText(text)
    .replace(/\u2019/g, "'")
    .split(/^-- ?$/m)[0]!;
  const sentences = own.match(/[^.!?\n]+[.!?]*/g) ?? [];
  return sentences.some((sentence) => {
    if (NEGATED.test(sentence) || FOOTER.test(sentence)) return false;
    if (/\?/.test(sentence) && !ASKS_US.test(sentence)) return false;
    return STOP_ORDER.test(sentence) || STOP_ALONE.test(sentence);
  });
}

const MEETING =
  /\b((book|schedule|set up|arrange)\w* (a |the )?(call|meeting|demo|time)|calendar invite|calendly|let'?s meet|invite accepted)\b/i;
/** Asking for a meeting is interest. It is not a booked meeting yet. */
const ASKS_TO_MEET =
  /\b(can|could|shall|should|may|would|want to|like to|let'?s|how about)\b[^.!\n]*\b(book|schedule|set up|arrange)\w*\b/i;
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
  if (MEETING.test(fresh)) return ASKS_TO_MEET.test(fresh) ? 'Interested' : 'Meeting Booked';
  return POSITIVE.test(fresh) ? 'Interested' : null;
}
