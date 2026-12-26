import { templateProblems } from './personalize.js';
import { escapeHtml } from '../lib/html.js';

/** One email of a sequence as an agent writes it: plain text with {{variables}}. */
export interface DraftEmail {
  subject: string;
  paragraphs: string[];
  waitDays: number;
}

/** The variables an AI draft may use. Every lead has these fields, though some can be empty. */
const DRAFT_VARIABLES = new Set(['firstname', 'lastname', 'company', 'title', 'location']);
const MAX_WORDS = 150;
const MAX_SUBJECT = 90;
/** Words in square brackets that a writer left for a person to fill in, such as [your name]. */
const PLACEHOLDER = /\[[a-z][^\]\n]{1,60}\]/gi;

export const placeholdersIn = (text: string): string[] => [
  ...new Set(text.match(PLACEHOLDER) ?? []),
];

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;

/** Mistakes a program can find for certain. The reviewer agent looks at the rest. */
export function draftProblems(emails: DraftEmail[]): string[] {
  return emails.flatMap((email, index) => {
    const text = [email.subject, ...email.paragraphs].join('\n');
    const unknown = [...text.matchAll(/\{\{\s*([\w .-]+?)\s*(?:\|[^{}]*)?\}\}/g)]
      .map((match) => match[1]!)
      .filter((name) => !DRAFT_VARIABLES.has(name.toLowerCase().replace(/[^a-z0-9]/g, '')));
    const words = wordsIn(email.paragraphs.join(' '));
    return [
      index === 0 && !email.subject.trim() && 'it has no subject.',
      email.subject.length > MAX_SUBJECT && `the subject is longer than ${MAX_SUBJECT} letters.`,
      !words && 'it has no text.',
      words > MAX_WORDS && `it has ${words} words. The most is ${MAX_WORDS}.`,
      ...placeholdersIn(text).map((item) => `it still has the placeholder ${item}.`),
      ...[...new Set(unknown)].map((name) => `{{${name}}} is not a lead field.`),
      ...templateProblems(text),
    ]
      .filter((problem): problem is string => Boolean(problem))
      .map((problem) => `Email ${index + 1}: ${problem}`);
  });
}

const MAX_WAIT_DAYS = 30;
const DEFAULT_WAIT_DAYS = 3;

/** Whole days between emails, inside sane limits. The first email never waits. */
export function waitDaysOf(email: DraftEmail, index: number): number {
  if (index === 0) return 0;
  const days = Math.round(email.waitDays);
  return days >= 1 ? Math.min(days, MAX_WAIT_DAYS) : DEFAULT_WAIT_DAYS;
}

/** An approved first line goes before the first real sentence. A lead without one sees nothing. */
const FIRST_LINE_TAG = '{% if first_line %}{{first_line}} {% endif %}';
const GREETING = /^(hi|hello|hey|dear|good (morning|afternoon))\b.{0,60}$/i;

/** The email as HTML for the editor. */
export function emailHtml(email: DraftEmail, withFirstLine = false): string {
  const paragraphs = email.paragraphs.map((text) => text.trim()).filter(Boolean);
  const target = paragraphs.length > 1 && GREETING.test(paragraphs[0]!) ? 1 : 0;
  return paragraphs
    .map((text, index) => {
      const tag = withFirstLine && index === target ? FIRST_LINE_TAG : '';
      return `<p>${tag}${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
    })
    .join('');
}

export const cleanSubject = (subject: string) => subject.replace(/[\r\n]+/g, ' ').trim();
