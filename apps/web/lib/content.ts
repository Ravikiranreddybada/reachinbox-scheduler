export const VARIABLES = [
  { name: 'firstName', label: 'First name' },
  { name: 'lastName', label: 'Last name' },
  { name: 'company', label: 'Company' },
  { name: 'title', label: 'Job title' },
  { name: 'location', label: 'Location' },
  { name: 'website', label: 'Website' },
  { name: 'email', label: 'Email' },
];

export const plainText = (html: string) =>
  html
    .replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

const RISKY =
  /\b(free money|act now|100% free|guarantee(d)?|click here|winner|cash|urgent|limited time|no obligation|risk[- ]free|buy now)\b/gi;
const MAX_WORDS = 150;
const MIN_WORDS = 20;
const MAX_SUBJECT = 60;

export interface ContentCheck {
  label: string;
  ok: boolean;
  tip: string;
}

/** Simple writing rules. It is a checklist, not a prediction of delivery. */
export function checkContent(
  subject: string,
  html: string,
): { score: number; checks: ContentCheck[] } {
  const text = plainText(html);
  const words = text ? text.split(' ').length : 0;
  const all = `${subject} ${text}`;
  const risky = [...new Set((all.match(RISKY) ?? []).map((word) => word.toLowerCase()))];
  const links = (html.match(/<a\s/gi) ?? []).length;
  const letters = subject.replace(/\{\{.*?\}\}/g, '').replace(/[^a-z]/gi, '');
  const checks: ContentCheck[] = [
    {
      label: 'Short subject',
      ok: subject.length > 0 && subject.length <= MAX_SUBJECT,
      tip: `Use 1 to ${MAX_SUBJECT} characters.`,
    },
    {
      label: 'Good length',
      ok: words >= MIN_WORDS && words <= MAX_WORDS,
      tip: `Use ${MIN_WORDS} to ${MAX_WORDS} words. Now: ${words}.`,
    },
    {
      label: 'Personal',
      ok: /\{\{\s*\w+/.test(all),
      tip: 'Add a variable, for example {{firstName}}.',
    },
    { label: 'Few links', ok: links <= 2, tip: `Use 2 links or fewer. Now: ${links}.` },
    {
      label: 'No pushy words',
      ok: risky.length === 0,
      tip: risky.length ? `Remove: ${risky.join(', ')}.` : '',
    },
    {
      label: 'Calm subject',
      ok: !/!{2,}/.test(subject) && !(letters.length > 5 && letters === letters.toUpperCase()),
      tip: 'Do not use all capitals or many exclamation marks.',
    },
  ];
  const score = Math.round((checks.filter((check) => check.ok).length / checks.length) * 100);
  return { score, checks };
}

const VARIABLE = /\{\{\s*([\w .-]{1,60}?)\s*(?:\|([^{}]{0,200}))?\}\}/g;
const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CHOICE = /\{([^{}]*\|[^{}]*)\}/;
export const hasChoices = (template: string) => CHOICE.test(template.replace(VARIABLE, ''));

/** Picks one wording from each {a|b}. `turn` moves every choice to its next wording. */
export function spin(template: string, turn = 0): string {
  const variables: string[] = [];
  let text = template.replace(VARIABLE, (match) => {
    variables.push(match);
    return `\0${variables.length - 1}\0`;
  });
  for (let count = 0; count < 200 && CHOICE.test(text); count += 1) {
    text = text.replace(CHOICE, (_match, body: string) => {
      const options = body.split('|');
      return options[turn % options.length]!;
    });
  }
  return text.replace(/\0(\d+)\0/g, (_match, index: string) => variables[Number(index)]!);
}

/** Fills variables for a preview, with the same rules as the API uses when it sends. */
export function preview(template: string, lead: object, html = false): string {
  const { custom, ...known } = lead as { custom?: Record<string, unknown> };
  const values = new Map(
    [...Object.entries(custom ?? {}), ...Object.entries(known)].map(([name, value]) => [
      key(name),
      String(value ?? '').trim(),
    ]),
  );
  return template.replace(VARIABLE, (_match, name: string, fallback = '') => {
    const value = values.get(key(name));
    return value ? (html ? escape(value) : value) : fallback.trim();
  });
}

/** A signature with the sending mailbox's variables and the lead's, as campaign emails get it. */
export function fillSignature(
  signature: string,
  sender: { email: string; displayName: string | null },
  lead: object = {},
): string {
  const name = sender.displayName?.trim() ?? '';
  return preview(
    signature,
    {
      ...lead,
      sender_name: name,
      sender_first_name: name.split(/\s+/)[0] ?? '',
      sender_email: sender.email,
    },
    true,
  );
}
