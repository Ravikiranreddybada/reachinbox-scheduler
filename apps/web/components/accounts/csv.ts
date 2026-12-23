import Papa from 'papaparse';

export interface ServerInput {
  host: string;
  port: number;
  user: string;
  password: string;
}
export interface AccountInput {
  email: string;
  displayName: string;
  smtp?: ServerInput;
  imap?: ServerInput;
}

export const ACCOUNT_CSV =
  'email,display name,smtp host,smtp port,smtp user,smtp password,imap host,imap port,imap user,imap password\n';

const normal = (header: string) => header.toLowerCase().replace(/[^a-z]/g, '');

/** Turns one row into an account. A server without a host is left out. */
export function toAccount(row: Record<string, string>): AccountInput {
  const read = (name: string) => (row[name] ?? '').trim();
  const server = (kind: 'smtp' | 'imap', port: number): ServerInput | undefined =>
    read(`${kind}host`)
      ? {
          host: read(`${kind}host`),
          port: Number(read(`${kind}port`)) || port,
          user: read(`${kind}user`) || read('email'),
          password: row[`${kind}password`] ?? '',
        }
      : undefined;
  return {
    email: read('email'),
    displayName: read('displayname') || `${read('firstname')} ${read('lastname')}`.trim(),
    smtp: server('smtp', 587),
    imap: server('imap', 993),
  };
}

export const readAccounts = (file: File): Promise<AccountInput[]> =>
  new Promise((resolve, reject) =>
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: normal,
      complete: ({ data }) => resolve(data.map(toAccount).filter((account) => account.email)),
      error: () => reject(new Error('This file could not be read.')),
    }),
  );
