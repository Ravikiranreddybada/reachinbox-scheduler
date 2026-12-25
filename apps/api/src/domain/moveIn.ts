import { DOMAIN } from './blocklist.js';

/**
 * Move-in assistant (#15): what each kind of file may hold, which column goes
 * where, and how a row is read. Pure, so a test can cover every rule.
 */
export const KINDS = ['leads', 'suppressions', 'blocklist'] as const;
export type Kind = (typeof KINDS)[number];

export const FIELDS: Record<Kind, readonly string[]> = {
  leads: [
    'email',
    'firstName',
    'lastName',
    'company',
    'title',
    'location',
    'phone',
    'website',
    'linkedin',
    'custom',
  ],
  suppressions: ['email', 'reason', 'note'],
  blocklist: ['value'],
};
export const SKIP = 'skip';
export const MAX_ROWS = 5_000;

const squash = (header: string) => header.toLowerCase().replace(/[^a-z]/g, '');

/** Column names other tools use, by kind. */
const ALIASES: Record<Kind, Record<string, string>> = {
  leads: {
    email: 'email',
    emailaddress: 'email',
    workemail: 'email',
    mail: 'email',
    firstname: 'firstName',
    first: 'firstName',
    givenname: 'firstName',
    lastname: 'lastName',
    last: 'lastName',
    surname: 'lastName',
    company: 'company',
    companyname: 'company',
    organization: 'company',
    account: 'company',
    title: 'title',
    jobtitle: 'title',
    position: 'title',
    location: 'location',
    city: 'location',
    country: 'location',
    phone: 'phone',
    phonenumber: 'phone',
    mobile: 'phone',
    website: 'website',
    companywebsite: 'website',
    url: 'website',
    linkedin: 'linkedin',
    linkedinurl: 'linkedin',
    linkedinprofile: 'linkedin',
  },
  suppressions: {
    email: 'email',
    emailaddress: 'email',
    address: 'email',
    reason: 'reason',
    type: 'reason',
    status: 'reason',
    note: 'note',
    notes: 'note',
    comment: 'note',
  },
  blocklist: {
    domain: 'value',
    email: 'value',
    emailaddress: 'value',
    address: 'value',
    value: 'value',
    blocked: 'value',
    entry: 'value',
  },
};

export type Mapping = Record<string, string>;

/** A first guess for every column. A field is given to the first column that names it. */
export function suggestMapping(kind: Kind, headers: string[]): Mapping {
  const taken = new Set<string>();
  const mapping: Mapping = {};
  for (const header of headers) {
    const field = ALIASES[kind][squash(header)];
    if (field && !taken.has(field)) {
      taken.add(field);
      mapping[header] = field;
    } else {
      mapping[header] = kind === 'leads' ? 'custom' : SKIP;
    }
  }
  return mapping;
}

/** The mapping must name the needed column once, and only known fields. Returns a message when not. */
export function mappingProblem(kind: Kind, mapping: Mapping): string | null {
  const known = new Set([...FIELDS[kind], SKIP]);
  const used = Object.values(mapping).filter((field) => field !== SKIP && field !== 'custom');
  const unknown = Object.values(mapping).find((field) => !known.has(field));
  if (unknown) return `"${unknown}" is not a field for this kind of file.`;
  if (new Set(used).size !== used.length) return 'Each field can be set on one column only.';
  const needed = kind === 'blocklist' ? 'value' : 'email';
  if (!used.includes(needed)) {
    return kind === 'blocklist'
      ? 'Choose the column that holds the domains or addresses.'
      : 'Choose the column that holds the email address.';
  }
  return null;
}

export type SuppressionKind = 'UNSUBSCRIBE' | 'BOUNCE' | 'COMPLAINT' | 'MANUAL';

/** Other tools write the reason in their own words. */
export function readReason(text: string | undefined): SuppressionKind {
  const word = (text ?? '').toLowerCase();
  if (/bounc/.test(word)) return 'BOUNCE';
  if (/complain|spam|abuse/.test(word)) return 'COMPLAINT';
  if (/unsub|opt.?out|remov/.test(word)) return 'UNSUBSCRIBE';
  return 'MANUAL';
}

/** A domain or an address, lower case, or null when it is neither. */
export function blockEntry(text: string): string | null {
  const value = text.trim().toLowerCase().replace(/^@/, '');
  if (DOMAIN.test(value)) return value;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254 ? value : null;
}

const MAX_CUSTOM = 30;

/** One sheet row, read through the mapping into the fields the app stores. */
export function readRow(kind: Kind, mapping: Mapping, row: Record<string, string>) {
  const out: Record<string, unknown> = {};
  const custom: Record<string, string> = {};
  for (const [header, field] of Object.entries(mapping)) {
    const value = (row[header] ?? '').trim();
    if (!value || field === SKIP) continue;
    if (field === 'custom') {
      if (Object.keys(custom).length < MAX_CUSTOM) {
        custom[header.slice(0, 60)] = value.slice(0, 1000);
      }
    } else out[field] = value;
  }
  if (kind === 'leads') out.custom = custom;
  return out;
}
