export const SERIES = [
  { key: 'sent', label: 'Sent', color: 'var(--series-1)' },
  { key: 'opened', label: 'Opened', color: 'var(--series-2)' },
  { key: 'clicked', label: 'Clicked', color: 'var(--series-3)' },
  { key: 'replied', label: 'Replied', color: 'var(--series-4)' },
] as const;
export type SeriesKey = (typeof SERIES)[number]['key'];
export type Day = { day: string } & Record<SeriesKey, number>;
export type DayRow = { day: string } & Partial<Record<SeriesKey, number>>;

const DAY_MS = 86_400_000;

/** The API returns only days with events. A line needs the empty days too. */
export function fillDays(rows: readonly DayRow[], from: string, to: string): Day[] {
  const known = new Map(rows.map((row) => [row.day, row]));
  const start = Date.parse(`${from}T00:00:00Z`);
  const length = Math.round((Date.parse(`${to}T00:00:00Z`) - start) / DAY_MS) + 1;
  return Array.from({ length: Math.max(0, length) }, (_, index) => {
    const day = new Date(start + index * DAY_MS).toISOString().slice(0, 10);
    const row = known.get(day);
    return {
      day,
      sent: row?.sent ?? 0,
      opened: row?.opened ?? 0,
      clicked: row?.clicked ?? 0,
      replied: row?.replied ?? 0,
    };
  });
}
