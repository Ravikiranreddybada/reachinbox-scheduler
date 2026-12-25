import { readOptions } from '../domain/campaignConfig.js';
import { prisma } from '../lib/infra.js';
import { roleIn } from '../lib/auth.js';
import { HttpError } from '../http/errors.js';
import type { AccountSettings } from './accountSettings.js';

/** The stage a tag leads to, or null when the tag feeds no deal. Case is ignored. */
export function stageForTag(settings: AccountSettings, tag: string | null): string | null {
  if (!tag) return null;
  const entry = Object.entries(settings.tagStages).find(
    ([name]) => name.toLowerCase() === tag.toLowerCase(),
  );
  const stage = entry?.[1];
  return stage && settings.pipelineStages.includes(stage) ? stage : null;
}

/**
 * A tag in the Onebox opens a deal for the conversation, or moves its open deal
 * forward. It never moves a deal back and never reopens a won or lost one, so
 * a person's decision always stands.
 */
export async function dealFromTag(
  userId: string,
  threadId: string,
  tag: string | null,
  settings: AccountSettings,
): Promise<void> {
  const stage = stageForTag(settings, tag);
  if (!stage) return;
  const thread = await prisma.thread.findFirst({
    where: { id: threadId, userId },
    include: {
      lead: true,
      campaignLead: { include: { campaign: { select: { options: true } } } },
    },
  });
  if (!thread) return;
  const prospectValue = thread.campaignLead
    ? readOptions(thread.campaignLead.campaign.options).prospectValue
    : undefined;
  const company = thread.lead?.company;
  const who = thread.contactName || thread.contactEmail;
  await prisma.deal.createMany({
    skipDuplicates: true,
    data: [
      {
        userId,
        threadId,
        leadId: thread.leadId,
        name: (company ? `${who} · ${company}` : who).slice(0, 200),
        stage,
        value: Math.round(prospectValue ?? settings.opportunityValue),
      },
    ],
  });
  const deal = await prisma.deal.findUnique({ where: { threadId } });
  if (!deal || deal.status !== 'OPEN') return;
  const order = settings.pipelineStages;
  if (order.indexOf(stage) > order.indexOf(deal.stage)) {
    await prisma.deal.updateMany({
      where: { id: deal.id, status: 'OPEN', stage: deal.stage },
      data: { stage },
    });
  }
}

/** An owner must be the workspace's owner or one of its members. */
export async function assertOwner(workspaceId: string, ownerId: string | null | undefined) {
  if (!ownerId) return;
  if (!(await roleIn(ownerId, workspaceId))) {
    throw new HttpError(400, 'The owner must be a member of this workspace.');
  }
}
