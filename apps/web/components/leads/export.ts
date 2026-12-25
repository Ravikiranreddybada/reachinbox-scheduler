import { downloadCsv } from '@/lib/api';
import { type Params, withParams } from '@/lib/query';

/**
 * Downloads the leads that match the filters as one CSV file. The server
 * builds the file (with custom columns, formula cells made harmless) and
 * keeps the export in the history. Returns the number of leads.
 */
export async function exportLeads(filters: Params, name: string): Promise<number> {
  const { page: _page, limit: _limit, ...rest } = filters;
  const text = await downloadCsv(withParams('/api/leads/export', rest), name);
  // Quoted cells can hold line breaks, so rows are counted outside quotes.
  let rows = 0;
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (char === '\n' && !quoted) rows += 1;
  }
  return Math.max(0, rows - 1);
}
