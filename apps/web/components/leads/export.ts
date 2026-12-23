import Papa from 'papaparse';
import { download } from '@/lib/leadCsv';
import type { Lead, Paged } from '@/lib/models';
import { type Params, send, withParams } from '@/lib/query';

const COLUMNS = [
  'email',
  'firstName',
  'lastName',
  'company',
  'title',
  'location',
  'phone',
  'website',
  'linkedin',
] as const;
const PAGE = 100;

/** Reads all pages of matching leads and saves them as one CSV file. */
export async function exportLeads(filters: Params, name: string): Promise<number> {
  const rows: Lead[] = [];
  for (let page = 1; ; page += 1) {
    const result = await send<Paged<Lead>>(
      'GET',
      withParams('/leads', { ...filters, page, limit: PAGE }),
    );
    rows.push(...result.items);
    if (!result.items.length || rows.length >= result.total) break;
  }
  const csv = Papa.unparse(
    rows.map((lead) => COLUMNS.map((column) => lead[column])),
    // A cell that starts like a formula could run in a spreadsheet, so it is made harmless.
    { escapeFormulae: true },
  );
  download(`${name.replace(/[^\w-]+/g, '-').toLowerCase()}.csv`, `${COLUMNS.join(',')}\n${csv}`);
  return rows.length;
}
