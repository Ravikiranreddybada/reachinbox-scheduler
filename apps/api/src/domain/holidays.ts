/**
 * National public holidays, computed from rules in code: no file to update
 * each year and no outside call. Regional days (a German state, a US state, a
 * Canadian province) are left out, because a campaign picks whole countries.
 */

export const HOLIDAY_COUNTRIES = [
  'US',
  'GB',
  'IE',
  'CA',
  'AU',
  'DE',
  'FR',
  'ES',
  'IT',
  'NL',
  'BR',
  'IN',
] as const;
export type HolidayCountry = (typeof HOLIDAY_COUNTRIES)[number];

const DAY_MS = 86_400_000;
const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const plus = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);
const key = (date: Date) => date.toISOString().slice(0, 10);

/** Easter Sunday, by the anonymous Gregorian algorithm. */
export function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(year, month, day);
}

/** The n-th weekday (0 is Sunday) of a month; n = -1 is the last one. */
function nth(year: number, month: number, weekday: number, n: number): Date {
  if (n > 0) {
    const first = utc(year, month, 1);
    return plus(first, ((weekday - first.getUTCDay() + 7) % 7) + (n - 1) * 7);
  }
  const last = utc(year, month + 1, 0);
  return plus(last, -((last.getUTCDay() - weekday + 7) % 7));
}

interface Rule {
  name: string;
  /** Null in a year the day is not kept. */
  date: (year: number) => Date | null;
  /** Moves to a weekday when it falls on a weekend, as the country's law says. */
  shift?: boolean;
}

/** How a country moves a weekend holiday. */
type Observed = 'none' | 'nearest' | 'next';

const fixed = (name: string, month: number, day: number, shift = false): Rule => ({
  name,
  date: (year) => utc(year, month, day),
  shift,
});
const fromEaster = (name: string, days: number): Rule => ({
  name,
  date: (year) => plus(easter(year), days),
});

const RULES: Record<HolidayCountry, { observed: Observed; rules: Rule[] }> = {
  US: {
    observed: 'nearest',
    rules: [
      fixed("New Year's Day", 1, 1, true),
      { name: 'Martin Luther King Jr. Day', date: (y) => nth(y, 1, 1, 3) },
      { name: "Presidents' Day", date: (y) => nth(y, 2, 1, 3) },
      { name: 'Memorial Day', date: (y) => nth(y, 5, 1, -1) },
      fixed('Juneteenth', 6, 19, true),
      fixed('Independence Day', 7, 4, true),
      { name: 'Labor Day', date: (y) => nth(y, 9, 1, 1) },
      { name: 'Columbus Day', date: (y) => nth(y, 10, 1, 2) },
      fixed('Veterans Day', 11, 11, true),
      { name: 'Thanksgiving', date: (y) => nth(y, 11, 4, 4) },
      fixed('Christmas Day', 12, 25, true),
    ],
  },
  GB: {
    observed: 'next',
    rules: [
      fixed("New Year's Day", 1, 1, true),
      fromEaster('Good Friday', -2),
      fromEaster('Easter Monday', 1),
      { name: 'Early May bank holiday', date: (y) => nth(y, 5, 1, 1) },
      { name: 'Spring bank holiday', date: (y) => nth(y, 5, 1, -1) },
      { name: 'Summer bank holiday', date: (y) => nth(y, 8, 1, -1) },
      fixed('Christmas Day', 12, 25, true),
      fixed('Boxing Day', 12, 26, true),
    ],
  },
  IE: {
    observed: 'next',
    rules: [
      fixed("New Year's Day", 1, 1, true),
      {
        name: "St Brigid's Day",
        date: (y) => (utc(y, 2, 1).getUTCDay() === 5 ? utc(y, 2, 1) : nth(y, 2, 1, 1)),
      },
      fixed("St Patrick's Day", 3, 17, true),
      fromEaster('Easter Monday', 1),
      { name: 'May bank holiday', date: (y) => nth(y, 5, 1, 1) },
      { name: 'June bank holiday', date: (y) => nth(y, 6, 1, 1) },
      { name: 'August bank holiday', date: (y) => nth(y, 8, 1, 1) },
      { name: 'October bank holiday', date: (y) => nth(y, 10, 1, -1) },
      fixed('Christmas Day', 12, 25, true),
      fixed("St Stephen's Day", 12, 26, true),
    ],
  },
  CA: {
    observed: 'next',
    rules: [
      fixed("New Year's Day", 1, 1, true),
      fromEaster('Good Friday', -2),
      // The last Monday before 25 May.
      {
        name: 'Victoria Day',
        date: (y) => plus(utc(y, 5, 24), -((utc(y, 5, 24).getUTCDay() + 6) % 7)),
      },
      fixed('Canada Day', 7, 1, true),
      { name: 'Labour Day', date: (y) => nth(y, 9, 1, 1) },
      { name: 'Thanksgiving', date: (y) => nth(y, 10, 1, 2) },
      fixed('Christmas Day', 12, 25, true),
      fixed('Boxing Day', 12, 26, true),
    ],
  },
  AU: {
    observed: 'next',
    rules: [
      fixed("New Year's Day", 1, 1, true),
      fixed('Australia Day', 1, 26, true),
      fromEaster('Good Friday', -2),
      fromEaster('Easter Monday', 1),
      fixed('Anzac Day', 4, 25),
      fixed('Christmas Day', 12, 25, true),
      fixed('Boxing Day', 12, 26, true),
    ],
  },
  DE: {
    observed: 'none',
    rules: [
      fixed('Neujahr', 1, 1),
      fromEaster('Karfreitag', -2),
      fromEaster('Ostermontag', 1),
      fixed('Tag der Arbeit', 5, 1),
      fromEaster('Christi Himmelfahrt', 39),
      fromEaster('Pfingstmontag', 50),
      fixed('Tag der Deutschen Einheit', 10, 3),
      fixed('Erster Weihnachtstag', 12, 25),
      fixed('Zweiter Weihnachtstag', 12, 26),
    ],
  },
  FR: {
    observed: 'none',
    rules: [
      fixed("Jour de l'an", 1, 1),
      fromEaster('Lundi de Pâques', 1),
      fixed('Fête du Travail', 5, 1),
      fixed('Victoire 1945', 5, 8),
      fromEaster('Ascension', 39),
      fromEaster('Lundi de Pentecôte', 50),
      fixed('Fête nationale', 7, 14),
      fixed('Assomption', 8, 15),
      fixed('Toussaint', 11, 1),
      fixed('Armistice', 11, 11),
      fixed('Noël', 12, 25),
    ],
  },
  ES: {
    observed: 'none',
    rules: [
      fixed('Año Nuevo', 1, 1),
      fixed('Epifanía del Señor', 1, 6),
      fromEaster('Viernes Santo', -2),
      fixed('Fiesta del Trabajo', 5, 1),
      fixed('Asunción de la Virgen', 8, 15),
      fixed('Fiesta Nacional de España', 10, 12),
      fixed('Todos los Santos', 11, 1),
      fixed('Día de la Constitución', 12, 6),
      fixed('Inmaculada Concepción', 12, 8),
      fixed('Navidad', 12, 25),
    ],
  },
  IT: {
    observed: 'none',
    rules: [
      fixed('Capodanno', 1, 1),
      fixed('Epifania', 1, 6),
      fromEaster("Lunedì dell'Angelo", 1),
      fixed('Festa della Liberazione', 4, 25),
      fixed('Festa del Lavoro', 5, 1),
      fixed('Festa della Repubblica', 6, 2),
      fixed('Ferragosto', 8, 15),
      // A national holiday again from 2026.
      { name: 'San Francesco', date: (y) => (y >= 2026 ? utc(y, 10, 4) : null) },
      fixed('Ognissanti', 11, 1),
      fixed('Immacolata Concezione', 12, 8),
      fixed('Natale', 12, 25),
      fixed('Santo Stefano', 12, 26),
    ],
  },
  NL: {
    observed: 'none',
    rules: [
      fixed('Nieuwjaarsdag', 1, 1),
      fromEaster('Tweede paasdag', 1),
      // On a Sunday it moves to the Saturday before.
      { name: 'Koningsdag', date: (y) => utc(y, 4, utc(y, 4, 27).getUTCDay() === 0 ? 26 : 27) },
      fromEaster('Hemelvaartsdag', 39),
      fromEaster('Tweede pinksterdag', 50),
      fixed('Eerste kerstdag', 12, 25),
      fixed('Tweede kerstdag', 12, 26),
    ],
  },
  BR: {
    observed: 'none',
    rules: [
      fixed('Confraternização Universal', 1, 1),
      fromEaster('Sexta-feira Santa', -2),
      fixed('Tiradentes', 4, 21),
      fixed('Dia do Trabalho', 5, 1),
      fixed('Independência do Brasil', 9, 7),
      fixed('Nossa Senhora Aparecida', 10, 12),
      fixed('Finados', 11, 2),
      fixed('Proclamação da República', 11, 15),
      fixed('Dia da Consciência Negra', 11, 20),
      fixed('Natal', 12, 25),
    ],
  },
  // Only the three national days. Other Indian holidays follow lunar calendars and the states.
  IN: {
    observed: 'none',
    rules: [
      fixed('Republic Day', 1, 26),
      fixed('Independence Day', 8, 15),
      fixed('Gandhi Jayanti', 10, 2),
    ],
  },
};

const isWeekend = (date: Date) => date.getUTCDay() === 0 || date.getUTCDay() === 6;

const cache = new Map<string, Map<string, string>>();

/** Every holiday of a country in one year, by YYYY-MM-DD, including the weekday it is kept on. */
export function holidaysOf(country: HolidayCountry, year: number): Map<string, string> {
  const id = `${country}:${year}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const { observed, rules } = RULES[country];
  const days = new Map<string, string>();
  const shifted: Array<[Date, string]> = [];
  for (const rule of rules) {
    const date = rule.date(year);
    if (!date || date.getUTCFullYear() !== year) continue;
    days.set(key(date), rule.name);
    if (rule.shift && isWeekend(date)) shifted.push([date, rule.name]);
  }
  for (const [date, name] of shifted.sort((a, b) => +a[0] - +b[0])) {
    const label = `${name} (observed)`;
    if (observed === 'nearest') {
      days.set(key(plus(date, date.getUTCDay() === 6 ? -1 : 1)), label);
    } else if (observed === 'next') {
      // The next weekday that is not a holiday already: Christmas on a Saturday
      // moves to Monday and Boxing Day to Tuesday.
      let day = plus(date, 1);
      while (isWeekend(day) || days.has(key(day))) day = plus(day, 1);
      days.set(key(day), label);
    }
  }
  cache.set(id, days);
  return days;
}

/** The holiday on a calendar day in any of the countries, as "Name (US)", or null. */
export function holidayOn(
  countries: readonly HolidayCountry[],
  year: number,
  month: number,
  day: number,
): string | null {
  const id = key(utc(year, month, day));
  for (const country of countries) {
    const name = holidaysOf(country, year).get(id);
    if (name) return `${name} (${country})`;
  }
  return null;
}
