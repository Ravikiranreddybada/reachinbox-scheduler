import { TZDate } from '@date-fns/tz';
import type { CampaignSchedule } from './campaignConfig.js';
import { holidayOn } from './holidays.js';
import { leadZone } from './leadZone.js';

const SEARCH_DAYS = 370;

/** Calendar day in the schedule's time zone, as YYYY-MM-DD. Daily limits use this key. */
export function localDay(at: Date, timezone: string): string {
  const local = new TZDate(at.getTime(), timezone);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

/** First instant of the next calendar day in the given zone. */
export function startOfNextDay(at: Date, timezone: string): Date {
  const local = new TZDate(at.getTime(), timezone);
  return new Date(
    new TZDate(local.getFullYear(), local.getMonth(), local.getDate() + 1, timezone).getTime(),
  );
}

const minutes = (clock: string) => {
  const [hour, minute] = clock.split(':').map(Number) as [number, number];
  return hour * 60 + minute;
};

/** The sending windows of one weekday, in minutes after midnight, joined where they touch. */
function windowsOf(schedule: CampaignSchedule, weekday: number): Array<[number, number]> {
  const all = [{ days: schedule.days, from: schedule.from, to: schedule.to }, ...schedule.windows]
    .filter((window) => window.days.includes(weekday))
    .map((window): [number, number] => [minutes(window.from), minutes(window.to)])
    .sort((a, b) => a[0] - b[0]);
  const joined: Array<[number, number]> = [];
  for (const [from, to] of all) {
    const last = joined.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

/** A calendar day in the schedule's zone, `offset` days after `at`. Noon avoids a daylight-saving gap. */
function dayAt(schedule: CampaignSchedule, at: number, offset = 0) {
  const base = new TZDate(at, schedule.timezone);
  const noon = new TZDate(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + offset,
    12,
    0,
    schedule.timezone,
  );
  const year = noon.getFullYear();
  const month = noon.getMonth();
  const date = noon.getDate();
  return {
    weekday: noon.getDay(),
    holiday: schedule.holidays.length ? holidayOn(schedule.holidays, year, month + 1, date) : null,
    /** An instant on this day, from minutes after midnight in the zone. */
    at: (value: number) =>
      new TZDate(
        year,
        month,
        date,
        Math.floor(value / 60),
        value % 60,
        schedule.timezone,
      ).getTime(),
  };
}

/** The holiday that keeps `at` from sending, as "Christmas Day (GB)", or null. */
export function holidayAt(schedule: CampaignSchedule, at: Date): string | null {
  return schedule.holidays.length ? dayAt(schedule, at.getTime()).holiday : null;
}

/** When the window that holds `at` closes. `at` itself when no window holds it. */
export function windowCloses(schedule: CampaignSchedule, at: Date): Date {
  const day = dayAt(schedule, at.getTime());
  for (const [from, to] of windowsOf(schedule, day.weekday)) {
    if (day.at(from) <= at.getTime() && at.getTime() < day.at(to)) return new Date(day.at(to));
  }
  return at;
}

/**
 * Earliest moment at or after `after` that lies inside a sending window, on a
 * day that is not a chosen holiday. Null when the campaign ends before that.
 * Built from wall-clock parts in the schedule's zone, so a daylight-saving
 * change keeps "09:00" at 09:00.
 */
export function nextSendTime(schedule: CampaignSchedule, after: Date): Date | null {
  const startsAt = schedule.startsAt ? Date.parse(schedule.startsAt) : 0;
  const endsAt = schedule.endsAt ? Date.parse(schedule.endsAt) : Infinity;
  const earliest = Math.max(after.getTime(), startsAt);

  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const day = dayAt(schedule, earliest, offset);
    if (day.holiday) continue;
    for (const [from, to] of windowsOf(schedule, day.weekday)) {
      const candidate = Math.max(earliest, day.at(from));
      if (candidate >= day.at(to)) continue;
      return candidate < endsAt ? new Date(candidate) : null;
    }
    if (day.at(0) >= endsAt) return null;
  }
  return null;
}

/**
 * The schedule one lead is sent on: the campaign's, in the lead's own zone
 * when `leadTimezone` is on and the zone is known. Day counts for limits keep
 * the campaign's zone; only the hours move.
 */
export function leadSchedule(
  schedule: CampaignSchedule,
  lead: { custom: unknown; location: string } | null | undefined,
): CampaignSchedule {
  if (!schedule.leadTimezone || !lead) return schedule;
  const zone = leadZone(lead);
  return zone && zone !== schedule.timezone ? { ...schedule, timezone: zone } : schedule;
}
