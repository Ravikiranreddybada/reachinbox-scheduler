import { env } from '../config/env.js';
import type { CampaignOptions, CampaignSchedule } from './campaignConfig.js';
import { leadSchedule, localDay, nextSendTime, startOfNextDay } from './sendWindow.js';

const domainOf = (address: string) => address.split('@')[1]?.toLowerCase() ?? '';

export interface PlannedSend {
  leadId: string;
  slot: number;
  at: Date;
}

/**
 * When each waiting lead gets the first email, and from which account. Pure:
 * launch uses it to create the rows and preflight to show the dates.
 * `ok: false` means the schedule ends before every lead is planned.
 */
export function planFirstSends(input: {
  senders: Array<{ id: string; email: string }>;
  /** `custom` and `location` give the lead's zone when `schedule.leadTimezone` is on. */
  leads: Array<{ id: string; email: string; custom?: unknown; location?: string }>;
  schedule: CampaignSchedule;
  options: CampaignOptions;
  waiting: Array<{ senderId: string; scheduledAt: Date }>;
  now: Date;
  providerFor: (email: string) => string | undefined;
}): { ok: true; sends: PlannedSend[] } | { ok: false; sends: PlannedSend[] } {
  const { senders, schedule, options, waiting, now, providerFor } = input;
  const gapMs = Math.max(schedule.gapMinutes * 60_000, env.MIN_SEND_INTERVAL_MS);
  const perDay = Math.min(options.dailyLimit, options.maxNewLeadsPerDay ?? Infinity);
  const planned = new Map<string, number>();
  for (const row of waiting) {
    const day = localDay(row.scheduledAt, schedule.timezone);
    planned.set(day, (planned.get(day) ?? 0) + 1);
  }
  // Each account starts after the emails it already has waiting, so leads added
  // later follow them. Its planned times stay sorted: with leads in several
  // zones a later lead can fit before an earlier one.
  const starts = senders.map((sender) => {
    const last = Math.max(
      0,
      ...waiting.filter((row) => row.senderId === sender.id).map((row) => +row.scheduledAt),
    );
    return Math.max(now.getTime(), last ? last + gapMs : 0);
  });
  const taken = senders.map((): number[] => []);
  /** First index whose time is at or after `value`. */
  const firstFrom = (list: number[], value: number) => {
    let low = 0;
    let high = list.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid]! < value) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  /** Earliest time in the lead's window that keeps the gap to every planned email of the account. */
  const fit = (slot: number, hours: CampaignSchedule): Date | null => {
    const list = taken[slot]!;
    let at = nextSendTime(hours, new Date(starts[slot]!));
    while (at) {
      const index = firstFrom(list, at.getTime() - gapMs + 1);
      const near = list[index];
      if (near !== undefined && near < at.getTime() + gapMs) {
        at = nextSendTime(hours, new Date(near + gapMs));
        continue;
      }
      if ((planned.get(localDay(at, schedule.timezone)) ?? 0) < perDay) return at;
      at = nextSendTime(hours, startOfNextDay(at, schedule.timezone));
    }
    return null;
  };
  const allSlots = senders.map((_, slot) => slot);
  const turns = new Map<string, number>();
  const turn = (key: string) => {
    const value = turns.get(key) ?? 0;
    turns.set(key, value + 1);
    return value;
  };
  /**
   * Takes the accounts in turn: those of the same provider if asked and
   * available, else all. With `spreadDomains`, the sending domains take turns
   * first and the mailboxes of the chosen domain after that, so a domain with
   * five mailboxes does not send five times as much as a domain with one.
   */
  const takeSlot = (email: string): number => {
    const provider = options.matchProvider ? providerFor(email) : undefined;
    const same =
      provider === 'google' || provider === 'microsoft'
        ? allSlots.filter((slot) => providerFor(senders[slot]!.email) === provider)
        : [];
    const group = same.length ? provider! : 'all';
    const slots = same.length ? same : allSlots;
    if (!options.spreadDomains) return slots[turn(group) % slots.length]!;
    const domains = [...new Set(slots.map((slot) => domainOf(senders[slot]!.email)))];
    const domain = domains[turn(group) % domains.length]!;
    const own = slots.filter((slot) => domainOf(senders[slot]!.email) === domain);
    return own[turn(`${group}\0${domain}`) % own.length]!;
  };
  const sends: PlannedSend[] = [];
  for (const lead of input.leads) {
    const slot = takeSlot(lead.email);
    const hours = leadSchedule(schedule, {
      custom: lead.custom ?? {},
      location: lead.location ?? '',
    });
    const at = fit(slot, hours);
    if (!at) return { ok: false, sends };
    const day = localDay(at, schedule.timezone);
    planned.set(day, (planned.get(day) ?? 0) + 1);
    const list = taken[slot]!;
    list.splice(firstFrom(list, at.getTime()), 0, at.getTime());
    // One zone keeps every account's times in order, as before.
    if (hours === schedule) starts[slot] = at.getTime() + gapMs;
    sends.push({ leadId: lead.id, slot, at });
  }
  return { ok: true, sends };
}
