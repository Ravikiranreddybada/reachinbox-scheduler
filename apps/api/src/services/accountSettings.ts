import { z } from 'zod';

const addresses = z.array(z.string().trim().toLowerCase().email()).max(10).default([]);

/** User.settings. Every field has a default, so older rows stay valid. */
export const accountSettings = z.object({
  theme: z.enum(['dark', 'light', 'system']).default('dark'),
  timezone: z.string().max(60).default('UTC'),
  opportunityValue: z.number().min(0).max(10_000_000).default(100),
  /** Tags replies by simple word rules. See domain/replyIntent.ts. */
  autoTag: z.boolean().default(true),
  /** Lets AI sort the replies. The word rules stay as the fallback. */
  aiTag: z.boolean().default(false),
  excludeAutomatic: z.boolean().default(true),
  cc: addresses,
  bcc: addresses,
  scheduledView: z.boolean().default(false),
  remindersView: z.boolean().default(false),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(30)
    .default(['Lead', 'Interested', 'Meeting Booked', 'Meeting Completed']),
});
export type AccountSettings = z.infer<typeof accountSettings>;
export const campaignDefaults = accountSettings;
