import { escapeHtml } from '../lib/html.js';
import { spin } from './spintax.js';

export interface LeadFields {
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  title: string;
  location: string;
  phone: string;
  website: string;
  linkedin: string;
  custom: unknown;
}

const VARIABLE = /\{\{\s*([\w .-]{1,60}?)\s*(?:\|([^{}]{0,200}))?\}\}/g;
const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

function valuesFor(lead: LeadFields): Map<string, string> {
  const { custom, ...known } = lead;
  const extra = custom && typeof custom === 'object' && !Array.isArray(custom) ? custom : {};
  const entries = [...Object.entries(extra), ...Object.entries(known)];
  const values = new Map(entries.map(([name, value]) => [normalize(name), String(value ?? '')]));
  values.set('fullname', `${lead.firstName} ${lead.lastName}`.trim());
  return values;
}

const CONDITION = /\{%\s*(?:if\s+(not\s+)?([\w.-]{1,60})|(else)|(endif))\s*%\}/gi;

interface Frame {
  /** True while this block's text is kept. */
  on: boolean;
  met: boolean;
  elsed: boolean;
}

/**
 * `{% if company %}…{% else %}…{% endif %}` and `{% if not company %}`. A name
 * is true when the lead has a value for it. Blocks can nest. A stray tag is
 * dropped and an unclosed block ends with the text; templateProblems names both.
 */
function applyConditions(template: string, values: Map<string, string>): string {
  if (!template.includes('{%')) return template;
  const stack: Frame[] = [];
  const kept = () => stack.every((frame) => frame.on);
  let out = '';
  let last = 0;
  for (const match of template.matchAll(CONDITION)) {
    if (kept()) out += template.slice(last, match.index);
    last = match.index! + match[0].length;
    const [, not, name, otherwise, end] = match;
    if (name) {
      const has = Boolean(values.get(normalize(name))?.trim());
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

/** Plain-language mistakes in `{% if %}` tags, for the launch check and the editor. */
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

function render(
  template: string,
  lead: LeadFields,
  encode: (value: string) => string,
  extra: Record<string, string> = {},
): string {
  const values = valuesFor(lead);
  for (const [name, value] of Object.entries(extra)) values.set(normalize(name), value);
  return applyConditions(template, values).replace(
    VARIABLE,
    (_match, name: string, fallback?: string) =>
      // The fallback is written by the user inside already encoded text, so it is not encoded again.
      values.get(normalize(name))?.trim()
        ? encode(values.get(normalize(name))!.trim())
        : (fallback ?? '').trim(),
  );
}

/** Lead values are untrusted CSV data, so they are escaped inside HTML. */
export const renderBody = (template: string, lead: LeadFields, seed = '') =>
  render(spin(template, seed), lead, escapeHtml);

/** The mailbox an email goes out from, for the sender variables of a signature. */
export interface SenderFields {
  email: string;
  displayName: string | null;
}

/**
 * Sender variables: `{{sender_name}}`, `{{sender_first_name}}` and `{{sender_email}}`.
 * They win over a lead column with the same name, because a signature is about the sender.
 */
export function senderValues(sender: SenderFields): Record<string, string> {
  const name = sender.displayName?.trim() ?? '';
  return {
    sender_name: name,
    sender_first_name: name.split(/\s+/)[0] ?? '',
    sender_email: sender.email,
  };
}

/** A signature takes the lead variables and the sender variables. Values are escaped like a body. */
export const renderSignature = (template: string, lead: LeadFields, sender: SenderFields) =>
  render(template, lead, escapeHtml, senderValues(sender));

/** Subjects are one header line: line breaks from lead data must not survive. */
export const renderSubject = (template: string, lead: LeadFields, seed = '') =>
  render(spin(template, seed), lead, (value) => value)
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 998);

/**
 * Variables in a template that would come out empty for this lead: no value
 * and no `{{name|fallback}}`. Uses the same matching as rendering.
 */
export function missingVariables(template: string, lead: LeadFields): string[] {
  const values = valuesFor(lead);
  const missing = new Set<string>();
  // A variable inside a block that is left out cannot come out empty.
  for (const match of applyConditions(template, values).matchAll(VARIABLE)) {
    const [, name, fallback] = match;
    if (!values.get(normalize(name!))?.trim() && !(fallback ?? '').trim())
      missing.add(name!.trim());
  }
  return [...missing];
}
