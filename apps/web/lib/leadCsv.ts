export const LEAD_FIELDS = [
  { value: 'email', label: 'Email' },
  { value: 'firstName', label: 'First name' },
  { value: 'lastName', label: 'Last name' },
  { value: 'company', label: 'Company' },
  { value: 'title', label: 'Job title' },
  { value: 'location', label: 'Location' },
  { value: 'phone', label: 'Phone' },
  { value: 'website', label: 'Website' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'custom', label: 'Custom field' },
  { value: 'skip', label: 'Do not import' },
];
export type ColumnMap = Record<string, string>;
export type LeadRow = Record<string, string | Record<string, string>>;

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

/** Guesses the field for each column. One field is used one time only. */
export function mapColumns(headers: string[]): ColumnMap {
  return headers.reduce<ColumnMap>((map, header) => {
    const field = ALIASES[header.toLowerCase().replace(/[^a-z]/g, '')];
    const free = field && !Object.values(map).includes(field);
    return { ...map, [header]: free ? field : 'custom' };
  }, {});
}

export const toLeadRows = (rows: Array<Record<string, string>>, map: ColumnMap): LeadRow[] =>
  rows.map((row) => {
    const entries = Object.entries(map).filter(([header]) => row[header]);
    const custom = Object.fromEntries(
      entries.filter(([, field]) => field === 'custom').map(([header]) => [header, row[header]!]),
    );
    return {
      ...Object.fromEntries(
        entries
          .filter(([, field]) => field !== 'custom' && field !== 'skip')
          .map(([header, field]) => [field, row[header]!]),
      ),
      ...(Object.keys(custom).length ? { custom } : {}),
    };
  });

export const SAMPLE_CSV =
  'email,first name,last name,company,job title,location\n' +
  'maya@example.com,Maya,Lindqvist,Example AB,Head of Sales,Stockholm\n';

export function download(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}
