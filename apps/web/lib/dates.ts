import { formatDistanceToNowStrict } from 'date-fns';

export const ago = (value: string) =>
  formatDistanceToNowStrict(new Date(value), { addSuffix: true });

/** YYYY-MM-DD of a moment in one time zone. */
export const dateInZone = (value: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(new Date(value));

/** Milliseconds that the zone is ahead of UTC at that moment. */
function zoneOffset(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return (
    Date.UTC(
      read('year'),
      read('month') - 1,
      read('day'),
      read('hour'),
      read('minute'),
      read('second'),
    ) - at
  );
}

function inZone(clock: string, timeZone: string): string {
  const wall = Date.parse(`${clock}Z`);
  const first = wall - zoneOffset(wall, timeZone);
  // The second pass corrects a guess that fell on the other side of a clock change.
  return new Date(wall - zoneOffset(first, timeZone)).toISOString();
}
export const startOfDay = (date: string, timeZone: string) =>
  inZone(`${date}T00:00:00.000`, timeZone);
export const endOfDay = (date: string, timeZone: string) =>
  new Date(Date.parse(inZone(`${date}T23:59:59.000`, timeZone)) + 999).toISOString();

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const allZones = (): string[] => [
  ...new Set(['UTC', localZone(), ...Intl.supportedValuesOf('timeZone')]),
];

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
