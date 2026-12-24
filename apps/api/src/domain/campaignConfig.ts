import { z } from 'zod';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time like 09:00');

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** When a campaign may send. Stored as JSON on Campaign.schedule. */
export const scheduleSchema = z
  .object({
    name: z.string().trim().max(80).default('Default schedule'),
    startsAt: z.string().datetime({ offset: true }).nullable().default(null),
    endsAt: z.string().datetime({ offset: true }).nullable().default(null),
    timezone: z.string().refine(isTimeZone, 'Unknown time zone').default('UTC'),
    /** 0 is Sunday. */
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).default([1, 2, 3, 4, 5]),
    from: clock.default('09:00'),
    to: clock.default('18:00'),
    /** Planned gap between two emails of one account. */
    gapMinutes: z.number().min(0).max(240).default(5),
  })
  .refine((value) => value.from < value.to, { message: 'End time must be after start time.' })
  .refine((value) => !value.startsAt || !value.endsAt || value.startsAt < value.endsAt, {
    message: 'End date must be after start date.',
  });
export type CampaignSchedule = z.infer<typeof scheduleSchema>;

const addresses = z.array(z.string().trim().toLowerCase().email()).max(10).default([]);

/** Campaign preferences. Stored as JSON on Campaign.options. */
export const optionsSchema = z.object({
  stopOnReply: z.boolean().default(true),
  stopOnDomainReply: z.boolean().default(false),
  bounceProtection: z.boolean().default(true),
  /** Percent. Checked only after the first 50 sent emails. */
  bounceThreshold: z.number().min(1).max(50).default(5),
  dailyLimit: z.number().int().min(1).max(10_000).default(200),
  maxNewLeadsPerDay: z.number().int().min(1).max(10_000).nullable().default(null),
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
  /** Do not email an address whose domain cannot receive mail. */
  skipUndeliverable: z.boolean().default(false),
  /** Write a reply draft for each new answer. A person sends it. */
  aiReplyDrafts: z.boolean().default(false),
  prospectValue: z.number().min(0).max(10_000_000).default(100),
  cc: addresses,
  bcc: addresses,
});
export type CampaignOptions = z.infer<typeof optionsSchema>;

/** Rows written before a field existed still parse, because every field has a default. */
export const readSchedule = (value: unknown): CampaignSchedule => scheduleSchema.parse(value ?? {});
export const readOptions = (value: unknown): CampaignOptions => optionsSchema.parse(value ?? {});
