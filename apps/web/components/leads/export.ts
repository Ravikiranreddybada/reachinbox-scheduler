import { API, ApiError } from '@/lib/api';
import { type Params, withParams } from '@/lib/query';

/**
 * Downloads the leads that match the filters as one CSV file. The server
 * builds the file (with custom columns, formula cells made harmless) and
 * keeps the export in the history. Returns the number of leads.
 */
export async function exportLeads(filters: Params, name: string): Promise<number> {
  const { page: _page, limit: _limit, ...rest } = filters;
  const response = await fetch(`${API}${withParams('/api/leads/export', rest)}`, {
    credentials: 'include',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new ApiError(error.error || `Export failed (${response.status})`, response.status);
  }
  const text = await response.text();
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const link = Object.assign(document.createElement('a'), {
    href: url,
    download: `${name.replace(/[^\w-]+/g, '-').toLowerCase()}.csv`,
  });
  link.click();
  URL.revokeObjectURL(url);
  // Quoted cells can hold line breaks, so rows are counted outside quotes.
  let rows = 0;
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (char === '\n' && !quoted) rows += 1;
  }
  return Math.max(0, rows - 1);
}
