import { randomUUID } from 'node:crypto';
import { optionsSchema, scheduleSchema } from '../domain/campaignConfig.js';
import { campaignDefaults } from './accountSettings.js';

interface NewSequence {
  name: string;
  /** The browser's zone. Used until the workspace chooses its own. */
  timezone?: string;
  idempotencyKey?: string;
  aiReplyDrafts?: boolean;
}

/** The fields of a new draft campaign, with the workspace's own defaults. */
export function newSequenceData(
  user: { id: string; settings: unknown },
  { name, timezone, idempotencyKey = randomUUID(), aiReplyDrafts }: NewSequence,
) {
  const defaults = campaignDefaults.parse(user.settings);
  return {
    userId: user.id,
    name,
    kind: 'SEQUENCE' as const,
    status: 'DRAFT' as const,
    idempotencyKey,
    payloadHash: 'sequence',
    schedule: scheduleSchema.parse({
      timezone: defaults.timezone === 'UTC' ? (timezone ?? 'UTC') : defaults.timezone,
    }),
    options: optionsSchema.parse({
      cc: defaults.cc,
      bcc: defaults.bcc,
      prospectValue: defaults.opportunityValue,
      aiReplyDrafts: aiReplyDrafts ?? defaults.aiReplyDrafts,
    }),
  };
}
