import { TZDate } from '@date-fns/tz';
import type { CampaignSchedule } from './campaignConfig.js';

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

/** The moment today's window closes in the schedule's zone. */
export function windowCloses(schedule: CampaignSchedule, at: Date): Date {
  const local = new TZDate(at.getTime(), schedule.timezone);
  const [hour, minute] = schedule.to.split(':').map(Number) as [number, number];
  return new Date(
    new TZDate(
      local.getFullYear(),
      local.getMonth(),
      local.getDate(),
      hour,
      minute,
      schedule.timezone,
    ).getTime(),
  );
}

/**
 * Earliest moment at or after `after` that lies inside a sending window.
 * Null when the campaign ends before that. Built from wall-clock parts in the
 * campaign's zone, so a daylight-saving change keeps "09:00" at 09:00.
 */
export function nextSendTime(schedule: CampaignSchedule, after: Date): Date | null {
  const startsAt = schedule.startsAt ? Date.parse(schedule.startsAt) : 0;
  const endsAt = schedule.endsAt ? Date.parse(schedule.endsAt) : Infinity;
  const earliest = Math.max(after.getTime(), startsAt);
  const base = new TZDate(earliest, schedule.timezone);
  const [fromHour, fromMinute] = schedule.from.split(':').map(Number) as [number, number];
  const [toHour, toMinute] = schedule.to.split(':').map(Number) as [number, number];

  for (let offset = 0; offset < SEARCH_DAYS; offset += 1) {
    const at = (hour: number, minute: number) =>
      new TZDate(
        base.getFullYear(),
        base.getMonth(),
        base.getDate() + offset,
        hour,
        minute,
        schedule.timezone,
      );
    const open = at(fromHour, fromMinute);
    if (!schedule.days.includes(open.getDay())) continue;
    const candidate = Math.max(earliest, open.getTime());
    if (candidate >= at(toHour, toMinute).getTime()) continue;
    return candidate < endsAt ? new Date(candidate) : null;
  }
  return null;
}
