/**
 * Reads the return date from an out-of-office reply, in English. Only dates
 * that can mean one thing count: "back on 5 January", "until Jan 5th, 2027",
 * "returning 2027-01-05", "back 13/01". A date like 05/01 could be May or
 * January, so it is ignored, and the follow-up keeps its own date.
 */

export interface CalendarDay {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};
const monthOf = (name: string) => MONTHS[name.toLowerCase().slice(0, 3)]!;
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?';
const YEAR = '(?:,?\\s*(\\d{4}))?';
const WEEKDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?\\s+)?';

/** Words after which a date is the day the person is back, or their last day away. */
const BACK = /\b(back|return(?:ing|s)?|available(?: again)?|in the office|reachable)\b/i;
const AWAY = /\b(until|till|til|through|thru|to)\b/i;

const FORMATS: Array<{
  pattern: RegExp;
  read: (match: RegExpExecArray) => [number, number, number | null] | null;
}> = [
  // 2027-01-05
  {
    pattern: /\b(\d{4})-(\d{2})-(\d{2})\b/,
    read: (m) => [Number(m[2]), Number(m[3]), Number(m[1])],
  },
  // January 5, 2027 / Monday, Jan 5th
  {
    pattern: new RegExp(`\\b${WEEKDAY}${MONTH}\\.?\\s+${DAY}\\b${YEAR}`, 'i'),
    read: (m) => [monthOf(m[1]!), Number(m[2]), m[3] ? Number(m[3]) : null],
  },
  // 5 January 2027 / Monday 5th of January
  {
    pattern: new RegExp(`\\b${WEEKDAY}${DAY}\\s+(?:of\\s+)?${MONTH}\\b${YEAR}`, 'i'),
    read: (m) => [monthOf(m[2]!), Number(m[1]), m[3] ? Number(m[3]) : null],
  },
  // 13/01, 1/13/2027: only when the day is over 12, so the order is certain.
  {
    pattern: /\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?\b/,
    read: (m) => {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const year = m[3] ? Number(m[3]) : null;
      if (a > 12 && b <= 12) return [b, a, year];
      if (b > 12 && a <= 12) return [a, b, year];
      return null;
    },
  },
];

const DAY_MS = 86_400_000;

function valid(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** The first date in a piece of text, with the year filled in from the received date. */
function firstDate(text: string, received: Date): { at: Date; index: number } | null {
  let best: { at: Date; index: number } | null = null;
  for (const { pattern, read } of FORMATS) {
    const match = pattern.exec(text);
    if (!match || (best && match.index >= best.index)) continue;
    const parts = read(match);
    if (!parts) continue;
    const [month, day, givenYear] = parts;
    let year = givenYear ?? received.getUTCFullYear();
    if (!valid(year, month, day)) continue;
    let at = Date.UTC(year, month - 1, day);
    // "Back January 5" written on 28 December means next year.
    if (!givenYear && at < received.getTime() - DAY_MS) {
      year += 1;
      if (!valid(year, month, day)) continue;
      at = Date.UTC(year, month - 1, day);
    }
    best = { at: new Date(at), index: match.index };
  }
  return best;
}

/**
 * The day the sender of an automatic reply is back, or null when the text
 * does not say so plainly, or names a day in the past or more than `maxDays`
 * ahead. "Away until 5 January" is read as back on that day; "through" and
 * "to" name the last day away, so the person is back the day after.
 */
export function returnDate(text: string, received: Date, maxDays: number): CalendarDay | null {
  // Lines of the quoted original say nothing about the return.
  const own = text
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 4000);
  const cue = new RegExp(`${BACK.source}|${AWAY.source}`, 'gi');
  for (let match = cue.exec(own); match; match = cue.exec(own)) {
    const after = own.slice(match.index + match[0].length, match.index + match[0].length + 60);
    const found = firstDate(after, received);
    // The date must follow the cue closely: "back in touch. Call me on 5/13" is not a return date.
    if (!found || found.index > 25) continue;
    // "Away 2 to 5 January" and "through 5 January" name the last day away.
    const through = /^(through|thru|to)$/i.test(match[0]);
    const at = new Date(found.at.getTime() + (through ? DAY_MS : 0));
    const ahead = at.getTime() - received.getTime();
    if (ahead <= -DAY_MS || ahead > maxDays * DAY_MS) return null;
    return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
  }
  return null;
}
