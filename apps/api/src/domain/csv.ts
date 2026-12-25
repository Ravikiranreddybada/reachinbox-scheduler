/**
 * CSV for lead files: quoted fields, "" inside quotes, CRLF or LF line ends,
 * and a byte-order mark. The first row is the header. Empty rows are left out.
 */
export function parseCsv(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') quoted = true;
    else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1;
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || record.length) {
    record.push(field);
    records.push(record);
  }
  const [head = [], ...body] = records.filter((row) => row.some((cell) => cell.trim()));
  const headers = head.map((name, index) => name.trim() || `Column ${index + 1}`);
  const rows = body.map((row) =>
    Object.fromEntries(headers.map((name, index) => [name, (row[index] ?? '').trim()])),
  );
  return { headers, rows };
}

/** The same column names as the web import (apps/web/lib/leadCsv.ts). */
const ALIASES: Record<string, string> = {
  email: 'email',
  emailaddress: 'email',
  mail: 'email',
  workemail: 'email',
  firstname: 'firstName',
  givenname: 'firstName',
  lastname: 'lastName',
  surname: 'lastName',
  familyname: 'lastName',
  company: 'company',
  companyname: 'company',
  organization: 'company',
  organisation: 'company',
  title: 'title',
  jobtitle: 'title',
  position: 'title',
  role: 'title',
  location: 'location',
  city: 'location',
  country: 'location',
  phone: 'phone',
  phonenumber: 'phone',
  mobile: 'phone',
  website: 'website',
  url: 'website',
  domain: 'website',
  linkedin: 'linkedin',
  linkedinurl: 'linkedin',
};
const MAX_CUSTOM = 30;

/** Turns sheet rows into lead rows. Unknown columns become custom fields. */
export function toLeadRows(headers: string[], rows: Array<Record<string, string>>) {
  const map = new Map<string, string>();
  for (const header of headers) {
    const field = ALIASES[header.toLowerCase().replace(/[^a-z]/g, '')];
    map.set(header, field && ![...map.values()].includes(field) ? field : 'custom');
  }
  return rows.map((row) => {
    const lead: Record<string, unknown> = {};
    const custom: Record<string, string> = {};
    for (const [header, field] of map) {
      const value = row[header];
      if (!value) continue;
      if (field !== 'custom') lead[field] = value;
      else if (Object.keys(custom).length < MAX_CUSTOM)
        custom[header.slice(0, 60)] = value.slice(0, 1000);
    }
    return { ...lead, custom };
  });
}

/** One CSV cell. A leading =, +, -, @ or tab is made harmless for spreadsheets. */
export function csvCell(value: unknown): string {
  const text = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const csvLine = (values: unknown[]) => `${values.map(csvCell).join(',')}\n`;
