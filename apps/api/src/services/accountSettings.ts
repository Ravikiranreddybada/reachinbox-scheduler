import { z } from 'zod';

const addresses = z.array(z.string().trim().toLowerCase().email()).max(10).default([]);
const tagList = z.array(z.string().trim().min(1).max(40)).max(30);

export const TAG_COLORS = [
  'grey',
  'blue',
  'green',
  'amber',
  'red',
  'purple',
  'pink',
  'teal',
] as const;

/** User.settings. Every field has a default, so older rows stay valid. */
export const accountSettings = z.object({
  theme: z.enum(['dark', 'light', 'system']).default('dark'),
  timezone: z.string().max(60).default('UTC'),
  opportunityValue: z.number().min(0).max(10_000_000).default(100),
  /** Tags replies by simple word rules. See domain/replyIntent.ts. */
  autoTag: z.boolean().default(true),
  /** Lets AI sort the replies. The word rules stay as the fallback. */
  aiTag: z.boolean().default(false),
  /** New campaigns prepare an AI answer to each reply. A person approves each one. */
  aiReplyDrafts: z.boolean().default(false),
  excludeAutomatic: z.boolean().default(true),
  cc: addresses,
  bcc: addresses,
  scheduledView: z.boolean().default(false),
  remindersView: z.boolean().default(false),
  tags: z
    .array(z.string().trim().min(1).max(40))
    .max(30)
    .default(['Lead', 'Interested', 'Meeting Booked', 'Meeting Completed']),
  /** A colour per tag, by name from TAG_COLORS. A tag without one is grey. */
  tagColors: z.record(z.string().max(40), z.enum(TAG_COLORS)).default({}),
  /** Tags that make the lead an opportunity (counted as "positive"). */
  positiveTags: tagList.default(['Interested', 'Meeting Booked', 'Meeting Completed']),
  /** Tags that count as a meeting in the funnel. */
  meetingTags: tagList.default(['Meeting Booked', 'Meeting Completed']),
  /** The open stages of the pipeline, in order. Won and lost are not stages. */
  pipelineStages: z
    .array(z.string().trim().min(1).max(40))
    .min(1)
    .max(12)
    .default(['Interested', 'Meeting booked', 'Meeting held', 'Proposal']),
  /** A tag that opens a deal, or moves it forward, at this stage. */
  tagStages: z.record(z.string().max(40), z.string().max(40)).default({
    Interested: 'Interested',
    'Meeting Booked': 'Meeting booked',
    'Meeting Completed': 'Meeting held',
  }),
  /** A booking page (https). Offered in the reply editor and to AI replies when a lead wants to meet. */
  calendarUrl: z
    .string()
    .trim()
    .max(500)
    .refine((value) => value === '' || /^https:\/\/[^\s]+$/i.test(value), 'Use an https:// link.')
    .default(''),
});
export type AccountSettings = z.infer<typeof accountSettings>;
export const campaignDefaults = accountSettings;
