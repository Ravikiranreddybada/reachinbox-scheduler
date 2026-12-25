/**
 * Plain-language lead search without AI: "CTOs in Berlin who opened",
 * "founders at acme.com not contacted". Known patterns become filters; the
 * words left over go to full-text search.
 */
export interface QueryFilters {
  title?: string;
  company?: string;
  location?: string;
  domain?: string;
  hasLinkedin?: 'true' | 'false';
  contacted?: 'true' | 'false';
  engagement?: 'opened' | 'clicked' | 'replied' | 'bounced';
  text?: string;
}

const ROLES: Record<string, string> = {
  ceo: 'CEO',
  cto: 'CTO',
  cfo: 'CFO',
  coo: 'COO',
  cmo: 'CMO',
  cio: 'CIO',
  cro: 'CRO',
  vp: 'VP',
  founder: 'Founder',
  cofounder: 'Co-founder',
  owner: 'Owner',
  president: 'President',
  partner: 'Partner',
  director: 'Director',
  manager: 'Manager',
  engineer: 'Engineer',
  developer: 'Developer',
  designer: 'Designer',
  recruiter: 'Recruiter',
  consultant: 'Consultant',
};
const STOP = new Set(
  'show me find get list all my the a an of and or who that which are is with people leads lead contacts contact persons person'.split(
    ' ',
  ),
);
const ENDS =
  '(?=\\s+(?:who|that|which|with|without|at|in|from|and|not|never|no|has|have)\\b|[,.;]|$)';
const singular = (word: string) => word.replace(/'s$/, '').replace(/(?<=[a-z]{2})s$/, '');

export function parseLeadQuery(input: string): QueryFilters {
  let rest = ` ${input.toLowerCase().replace(/\s+/g, ' ').trim()} `;
  const filters: QueryFilters = {};
  const take = (pattern: RegExp): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (match) rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
    return match;
  };

  const engaged = take(
    /\b(?:who |that )?(opened|clicked|replied|bounced)\b(?: (?:an |the |my )?(?:emails?|links?))?/,
  );
  if (engaged) filters.engagement = engaged[1] as QueryFilters['engagement'];
  if (take(/\b(?:not|never|un) ?(?:been )?contacted\b/)) filters.contacted = 'false';
  else if (take(/\b(?:already )?contacted\b/)) filters.contacted = 'true';
  if (take(/\b(?:without|no) linkedin\b/)) filters.hasLinkedin = 'false';
  else if (take(/\b(?:with|has|have) (?:a )?linkedin\b/)) filters.hasLinkedin = 'true';

  const domain = take(/(?:\bat )?@?\b((?:[a-z0-9-]+\.)+[a-z]{2,})\b/);
  if (domain) filters.domain = domain[1]!;
  const head = take(/\bheads? of ([a-z]+)\b/);
  const titles = head ? [`Head of ${head[1]![0]!.toUpperCase()}${head[1]!.slice(1)}`] : [];
  const place = take(new RegExp(`\\b(?:based in|located in|in|from) ([a-z][a-z .'-]*?)${ENDS}`));
  if (place) filters.location = titleCase(place[1]!);
  const company = take(
    new RegExp(`\\b(?:working at|works at|at) ([a-z0-9][a-z0-9 &.'-]*?)${ENDS}`),
  );
  if (company) filters.company = titleCase(company[1]!);

  const words: string[] = [];
  for (const raw of rest.split(/[\s,]+/).filter(Boolean)) {
    const word = raw.replace(/-/g, '');
    const role = ROLES[word] ?? ROLES[singular(word)];
    if (role) titles.push(role);
    else if (!STOP.has(raw)) words.push(raw);
  }
  if (titles.length) filters.title = [...new Set(titles)].join(', ');
  if (words.length) filters.text = words.join(' ');
  return filters;
}

const titleCase = (text: string) =>
  text.trim().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

/** Plain words for each filter, shown as chips so the person sees what was understood. */
export function describeFilters(filters: QueryFilters): string[] {
  const did = {
    opened: 'Opened an email',
    clicked: 'Clicked a link',
    replied: 'Replied',
    bounced: 'Bounced',
  };
  return [
    filters.title && `Title: ${filters.title}`,
    filters.company && `Company: ${filters.company}`,
    filters.location && `Location: ${filters.location}`,
    filters.domain && `Domain: ${filters.domain}`,
    filters.hasLinkedin && (filters.hasLinkedin === 'true' ? 'Has LinkedIn' : 'No LinkedIn'),
    filters.contacted && (filters.contacted === 'true' ? 'Contacted' : 'Not contacted'),
    filters.engagement && did[filters.engagement],
    filters.text && `Words: ${filters.text}`,
  ].filter((chip): chip is string => Boolean(chip));
}
