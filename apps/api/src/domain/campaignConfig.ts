import { z } from 'zod';
import { HOLIDAY_COUNTRIES } from './holidays.js';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time like 09:00');

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const weekdays = z.array(z.number().int().min(0).max(6)).min(1).max(7);

/** One more sending window on top of the main one, such as Saturday 10:00 to 13:00. */
const windowSchema = z
  .object({ days: weekdays, from: clock, to: clock })
  .refine((value) => value.from < value.to, { message: 'End time must be after start time.' });
export type SendWindow = z.infer<typeof windowSchema>;

/** When a campaign may send. Stored as JSON on Campaign.schedule. */
export const scheduleSchema = z
  .object({
    name: z.string().trim().max(80).default('Default schedule'),
    startsAt: z.string().datetime({ offset: true }).nullable().default(null),
    endsAt: z.string().datetime({ offset: true }).nullable().default(null),
    timezone: z.string().refine(isTimeZone, 'Unknown time zone').default('UTC'),
    /** 0 is Sunday. */
    days: weekdays.default([1, 2, 3, 4, 5]),
    from: clock.default('09:00'),
    to: clock.default('18:00'),
    /** Extra windows. Where they overlap the main one, the two join. */
    windows: z.array(windowSchema).max(6).default([]),
    /** The hours apply in each lead's own zone when it is known; the campaign's zone counts the days. */
    leadTimezone: z.boolean().default(false),
    /** Countries whose public holidays are left out. */
    holidays: z
      .array(z.enum(HOLIDAY_COUNTRIES))
      .max(HOLIDAY_COUNTRIES.length)
      .default([])
      .transform((list) => [...new Set(list)]),
    /** Planned gap between two emails of one account. */
    gapMinutes: z.number().min(0).max(240).default(5),
  })
  .refine((value) => value.from < value.to, { message: 'End time must be after start time.' })
  .refine((value) => !value.startsAt || !value.endsAt || value.startsAt < value.endsAt, {
    message: 'End date must be after start date.',
  });
export type CampaignSchedule = z.infer<typeof scheduleSchema>;

/** Up to 10 addresses, lower case. Also used for the CC and BCC of one step. */
export const addresses = z.array(z.string().trim().toLowerCase().email()).max(10).default([]);

/** Mail hosts a campaign can leave out. `gateway` is any security gateway, such as Mimecast. */
export const SKIPPABLE = ['google', 'microsoft', 'other', 'gateway'] as const;

/** Campaign preferences. Stored as JSON on Campaign.options. */
export const optionsSchema = z.object({
  stopOnReply: z.boolean().default(true),
  stopOnDomainReply: z.boolean().default(false),
  bounceProtection: z.boolean().default(true),
  /** Percent. Checked only after the first 50 sent emails. */
  bounceThreshold: z.number().min(1).max(50).default(5),
  dailyLimit: z.number().int().min(1).max(10_000).default(200),
  maxNewLeadsPerDay: z.number().int().min(1).max(10_000).nullable().default(null),
  /** Most emails a day to one company domain, across all campaigns. Shared domains like gmail.com are not counted. */
  companyDailyCap: z.number().int().min(1).max(1000).nullable().default(null),
  autoOptimize: z.enum(['off', 'reply', 'open', 'click']).default('off'),
  /** First emails take the free places of a day before follow-ups do. */
  prioritizeNewLeads: z.boolean().default(false),
  unsubscribeLink: z.boolean().default(true),
  /** What the unsubscribe page offers. `campaign` adds a choice to stop this campaign only. */
  unsubscribeScope: z.enum(['all', 'campaign']).default('all'),
  openTracking: z.boolean().default(true),
  linkTracking: z.boolean().default(true),
  textOnly: z.enum(['off', 'all', 'first']).default('off'),
  /** Give a lead an account of the same mail provider when one is selected. */
  matchProvider: z.boolean().default(false),
  /** Take the sending domains in turn, then the mailboxes of each, so every domain carries an equal share. */
  spreadDomains: z.boolean().default(false),
  /** Leave out leads whose mail is hosted by these, or that sit behind a security gateway. */
  skipProviders: z
    .array(z.enum(SKIPPABLE))
    .max(SKIPPABLE.length)
    .default([])
    .transform((list) => [...new Set(list)]),
  /** Do not email an address whose domain cannot receive mail. */
  skipUndeliverable: z.boolean().default(false),
  /** Write a reply draft for each new answer. A person sends it. */
  aiReplyDrafts: z.boolean().default(false),
  prospectValue: z.number().min(0).max(10_000_000).default(100),
  cc: addresses,
  bcc: addresses,
  /** A signature of the workspace, added under every step. Null adds none. */
  signatureId: z.string().cuid().nullable().default(null),
  /** A follow-up in the same thread quotes the email the lead got before it. */
  quotePrevious: z.boolean().default(false),
});
export type CampaignOptions = z.infer<typeof optionsSchema>;

/** Rows written before a field existed still parse, because every field has a default. */
export const readSchedule = (value: unknown): CampaignSchedule => scheduleSchema.parse(value ?? {});
export const readOptions = (value: unknown): CampaignOptions => optionsSchema.parse(value ?? {});
