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
const SHORTENERS =
  /\b(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly)\//i;
const MAX_WORDS = 150;
const MIN_WORDS = 20;
const MAX_SUBJECT = 60;
const MAX_LINKS = 2;

export interface ContentCheck {
  label: string;
  ok: boolean;
  /** Points this rule takes off when it fails. */
  points: number;
  /** Why the points were lost, or what the rule wants. */
  tip: string;
}

const shouting = (text: string) => {
  const letters = text.replace(/\{\{.*?\}\}/g, '').replace(/[^a-z]/gi, '');
  return letters.length > 5 && letters === letters.toUpperCase();
};

/**
 * Writing rules with fixed weights. The score is 100 minus the points of each
 * rule that fails, and every lost point names its reason. It is a checklist
 * for the writer, not a prediction of delivery.
 */
export function checkContent(
  subject: string,
  html: string,
): { score: number; checks: ContentCheck[] } {
  const text = plainText(html);
  const words = text ? text.split(' ').length : 0;
  const all = `${subject} ${text}`;
  const risky = [...new Set((all.match(RISKY) ?? []).map((word) => word.toLowerCase()))];
  const links = (html.match(/<a\s/gi) ?? []).length;
  const images = (html.match(/<img\s/gi) ?? []).length;
  const bangs = (text.match(/!/g) ?? []).length;
  const capsWords = (text.replace(/\{\{.*?\}\}/g, '').match(/\b[A-Z]{4,}\b/g) ?? []).length;
  const placeholders = all.match(/\[[^\]]+\]/g) ?? [];
  const tags = templateProblems(`${subject} ${html}`);
  const checks: ContentCheck[] = [
    {
      label: 'Has a subject',
      ok: subject.trim().length > 0,
      points: 20,
      tip: 'Step 1 needs a subject.',
    },
    {
      label: 'Short subject',
      ok: subject.length <= MAX_SUBJECT,
      points: 10,
      tip: `Use ${MAX_SUBJECT} characters or fewer. Now: ${subject.length}.`,
    },
    {
      label: 'Calm subject',
      ok: !/!{2,}/.test(subject) && !shouting(subject),
      points: 10,
      tip: 'Do not use all capitals or many exclamation marks in the subject.',
    },
    {
      label: 'Good length',
      ok: words >= MIN_WORDS && words <= MAX_WORDS,
      points: 10,
      tip: `Use ${MIN_WORDS} to ${MAX_WORDS} words. Now: ${words}.`,
    },
    {
      label: 'Personal',
      ok: /\{\{\s*\w+/.test(all),
      points: 10,
      tip: 'Add a variable, for example {{firstName}}.',
    },
    {
      label: 'Few links',
      ok: links <= MAX_LINKS,
      points: 10,
      tip: `Use ${MAX_LINKS} links or fewer. Now: ${links}.`,
    },
    {
      label: 'No link shorteners',
      ok: !SHORTENERS.test(html),
      points: 10,
      tip: 'Use the full address. Spam filters distrust short links.',
    },
    {
      label: 'No pushy words',
      ok: risky.length === 0,
      points: 10,
      tip: risky.length ? `Remove: ${risky.join(', ')}.` : 'Avoid sales phrases.',
    },
    {
      label: 'Calm text',
      ok: bangs <= 3 && capsWords < 3,
      points: 5,
      tip: `Use few exclamation marks and capital words. Now: ${bangs} "!" and ${capsWords} capital words.`,
    },
    {
      label: 'Text, not images',
      ok: images === 0,
      points: 5,
      tip: `A cold email reads best as plain words. Now: ${images} ${images === 1 ? 'image' : 'images'}.`,
    },
    {
      label: 'No placeholders',
      ok: placeholders.length === 0,
      points: 15,
      tip: `Replace ${placeholders.slice(0, 3).join(', ')} before you launch.`,
    },
    {
      label: 'Conditions are closed',
      ok: tags.length === 0,
      points: 15,
      tip: tags.join(' ') || 'Close every {% if %} with {% endif %}.',
    },
  ];
  // An empty email has no writing to judge, so it earns nothing.
  if (!words) return { score: 0, checks };
  const lost = checks.reduce((sum, check) => sum + (check.ok ? 0 : check.points), 0);
  return { score: Math.max(0, 100 - lost), checks };
}

const CONDITION = /\{%\s*(?:if\s+(not\s+)?([\w.-]{1,60})|(else)|(endif))\s*%\}/gi;

/** `{% if name %}…{% else %}…{% endif %}`, with the same rules as the API uses when it sends. */
function applyConditions(template: string, values: Map<string, string>): string {
  if (!template.includes('{%')) return template;
  const stack: Array<{ on: boolean; met: boolean; elsed: boolean }> = [];
  const kept = () => stack.every((frame) => frame.on);
  let out = '';
  let last = 0;
  for (const match of template.matchAll(CONDITION)) {
    if (kept()) out += template.slice(last, match.index);
    last = match.index! + match[0].length;
    const [, not, name, otherwise, end] = match;
    if (name) {
      const has = Boolean(values.get(key(name)));
      const met = not ? !has : has;
      stack.push({ on: met, met, elsed: false });
    } else if (otherwise) {
      const frame = stack.at(-1);
      if (frame && !frame.elsed) {
        frame.elsed = true;
        frame.on = !frame.met;
      }
    } else if (end) {
      stack.pop();
    }
  }
  if (kept()) out += template.slice(last);
  return out;
}

/** Mistakes in `{% if %}` tags, in the same words as the launch check. */
export function templateProblems(template: string): string[] {
  const problems = new Set<string>();
  let depth = 0;
  const elsed: boolean[] = [];
  for (const match of template.matchAll(CONDITION)) {
    const [, , name, otherwise, end] = match;
    if (name) {
      depth += 1;
      elsed.push(false);
    } else if (otherwise) {
      if (!depth) problems.add('An {% else %} has no {% if %} before it.');
      else if (elsed.at(-1)) problems.add('An {% if %} has two {% else %} tags.');
      else elsed[elsed.length - 1] = true;
    } else if (end) {
      if (!depth) problems.add('An {% endif %} has no {% if %} before it.');
      else {
        depth -= 1;
        elsed.pop();
      }
    }
  }
  if (depth) problems.add('An {% if %} is not closed with {% endif %}.');
  const leftover = template.replace(CONDITION, '').match(/\{%[^%]*%\}/);
  if (leftover) problems.add(`"${leftover[0].slice(0, 40)}" is not a tag SupMail knows.`);
  return [...problems];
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
  return applyConditions(template, values).replace(
    VARIABLE,
    (_match, name: string, fallback = '') => {
      const value = values.get(key(name));
      return value ? (html ? escape(value) : value) : fallback.trim();
    },
  );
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
