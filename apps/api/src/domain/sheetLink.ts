/**
 * A Google Sheets share link, turned into its CSV export address. Only
 * docs.google.com links are taken, so the server never fetches another site here.
 */
export function parseSheetLink(
  link: string,
): { sheetId: string; gid: string; csvUrl: string } | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com') return null;
  const sheetId = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})/.exec(url.pathname)?.[1];
  if (!sheetId) return null;
  const gid = /(?:^|[#&?])gid=(\d{1,15})/.exec(`${url.search}${url.hash}`)?.[1] ?? '0';
  return {
    sheetId,
    gid,
    csvUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`,
  };
}
