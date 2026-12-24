import type { Campaign, CampaignLeadStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { readOptions } from '../domain/campaignConfig.js';
import { HttpError } from '../http/errors.js';
import { roleIn } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';
import { atLeast } from '../lib/roles.js';
import { emailQueue } from '../queues/emailQueue.js';
import {
  activateCampaign,
  pauseCampaign,
  publishScheduled,
  scheduleNewLeads,
  stopLeads,
} from './sequence.js';

export const CAMPAIGN_ACTIONS = ['pause', 'resume', 'archive', 'restore', 'delete'] as const;
export type CampaignAction = (typeof CAMPAIGN_ACTIONS)[number];

/**
 * One lifecycle change of one campaign. The single routes and the bulk route
 * both use it, so a change has the same rules wherever it starts.
 */
export async function runCampaignAction(campaign: Campaign, action: CampaignAction): Promise<void> {
  const { id } = campaign;
  if (action === 'pause') {
    if (!(await pauseCampaign(id))) throw new HttpError(409, 'Only a running campaign can pause.');
    return;
  }
  if (action === 'resume') {
    if (campaign.status !== 'PAUSED') {
      throw new HttpError(409, 'Only a paused campaign can resume.', 'NOT_PAUSED');
    }
    // Quick sends can pause too, so resume handles both kinds.
    if (campaign.kind === 'SEQUENCE') await activateCampaign(id);
    else {
      await prisma.campaign.updateMany({
        where: { id, status: 'PAUSED' },
        data: { status: 'ACTIVE' },
      });
      await publishScheduled(id);
    }
    return;
  }
  if (campaign.status === 'ACTIVE') {
    const verb = action === 'delete' ? 'delete' : 'archive';
    throw new HttpError(409, `Pause the campaign before you ${verb} it.`, 'CAMPAIGN_ACTIVE');
  }
  if (action === 'archive' || action === 'restore') {
    await prisma.campaign.update({
      where: { id },
      data: { archivedAt: action === 'archive' ? new Date() : null },
    });
    return;
  }
  const waiting = await prisma.email.findMany({
    where: { campaignId: id, status: 'SCHEDULED' },
    select: { id: true },
  });
  await Promise.allSettled(waiting.map((row) => emailQueue.remove(row.id)));
  await prisma.campaign.delete({ where: { id } });
}

export type BulkResult = { id: string; ok: true } | { id: string; ok: false; error: string };

/** Each campaign is changed on its own, so one refusal does not stop the others. */
export async function runBulkAction(
  userId: string,
  ids: string[],
  action: CampaignAction,
): Promise<BulkResult[]> {
  const campaigns = await prisma.campaign.findMany({
    where: { id: { in: ids }, userId, kind: { in: ['QUICK', 'SEQUENCE'] } },
  });
  const byId = new Map(campaigns.map((row) => [row.id, row]));
  const results: BulkResult[] = [];
  for (const id of new Set(ids)) {
    const campaign = byId.get(id);
    if (!campaign) {
      results.push({ id, ok: false, error: 'Campaign not found' });
      continue;
    }
    try {
      await runCampaignAction(campaign, action);
      results.push({ id, ok: true });
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      results.push({ id, ok: false, error: error.message });
    }
  }
  return results;
}

/** Leads that asked to stop or whose address bounced are never moved into new mail. */
const NOT_MOVABLE: CampaignLeadStatus[] = ['BOUNCED', 'UNSUBSCRIBED'];

/**
 * Moves leads from one campaign to another of the same workspace. In the old
 * campaign they stop and their waiting emails are cancelled; a lead that got
 * nothing there is removed. In the new campaign they start at step 1, through
 * the normal launch checks.
 */
export async function moveLeads(
  userId: string,
  sourceId: string,
  campaignLeadIds: string[],
  targetId: string,
): Promise<{ moved: number; alreadyThere: number; notMovable: number }> {
  if (sourceId === targetId) throw new HttpError(422, 'Choose a different campaign.');
  const target = await prisma.campaign.findFirst({
    where: { id: targetId, userId, kind: 'SEQUENCE' },
  });
  if (!target) throw new HttpError(404, 'Campaign not found');
  if (target.status === 'COMPLETED') {
    throw new HttpError(409, 'That campaign has finished. Choose a draft, running or paused one.');
  }
  const rows = await prisma.campaignLead.findMany({
    where: { id: { in: campaignLeadIds }, campaignId: sourceId },
    select: { id: true, leadId: true, status: true },
  });
  const there = new Set(
    (
      await prisma.campaignLead.findMany({
        where: { campaignId: targetId, leadId: { in: rows.map((row) => row.leadId) } },
        select: { leadId: true },
      })
    ).map((row) => row.leadId),
  );
  const movable = rows.filter((row) => !NOT_MOVABLE.includes(row.status) && !there.has(row.leadId));
  if (movable.length) {
    const ids = movable.map((row) => row.id);
    const name = target.name || 'another campaign';
    await stopLeads({ id: { in: ids }, campaignId: sourceId }, 'STOPPED', `Moved to ${name}.`);
    // Leads that already got an email stay, so the old campaign's statistics stay correct.
    await prisma.campaignLead.deleteMany({
      where: {
        id: { in: ids },
        stepsSent: 0,
        emails: { none: { status: { in: ['SENT', 'PROCESSING'] } } },
      },
    });
    await prisma.campaignLead.createMany({
      data: movable.map((row) => ({ campaignId: targetId, leadId: row.leadId })),
      skipDuplicates: true,
    });
    await scheduleNewLeads(targetId);
  }
  return {
    moved: movable.length,
    alreadyThere: rows.filter((row) => there.has(row.leadId)).length,
    notMovable: rows.filter((row) => NOT_MOVABLE.includes(row.status)).length,
  };
}

/**
 * Moves a campaign that was never launched to another workspace of the same
 * person. Its steps, files, schedule and options go with it, and its leads are
 * added to the new workspace's leads. Mailboxes and the signature belong to the
 * old workspace, so they are left behind and chosen again there.
 */
export async function moveCampaign(
  accountId: string,
  fromWorkspace: string,
  campaignId: string,
  toWorkspace: string,
): Promise<{ id: string; workspaceId: string; leads: number }> {
  if (fromWorkspace === toWorkspace)
    throw new HttpError(422, 'The campaign is already in this workspace.');
  const role = await roleIn(accountId, toWorkspace);
  if (!role) throw new HttpError(404, 'Workspace not found');
  if (!atLeast(role, 'MEMBER')) {
    throw new HttpError(403, 'Your role in that workspace does not allow this.');
  }
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, userId: fromWorkspace, kind: 'SEQUENCE' },
  });
  if (!campaign) throw new HttpError(404, 'Campaign not found');
  if (campaign.launchedAt || (await prisma.email.count({ where: { campaignId } }))) {
    throw new HttpError(
      409,
      'Only a campaign that was never launched can move. Its sent emails belong to the mailboxes of this workspace.',
      'CAMPAIGN_LAUNCHED',
    );
  }
  const leads = await prisma.$transaction(async (tx) => {
    const rows = await tx.campaignLead.findMany({ where: { campaignId }, include: { lead: true } });
    // A lead the new workspace already has keeps its own values there.
    await tx.lead.createMany({
      data: rows.map(({ lead: { id: _id, userId: _user, createdAt: _at, custom, ...fields } }) => ({
        ...fields,
        custom: custom ?? {},
        userId: toWorkspace,
      })),
      skipDuplicates: true,
    });
    const targets = await tx.lead.findMany({
      where: { userId: toWorkspace, email: { in: rows.map((row) => row.lead.email) } },
      select: { id: true },
    });
    await tx.campaignLead.deleteMany({ where: { campaignId } });
    await tx.campaignLead.createMany({
      data: targets.map((lead) => ({ campaignId, leadId: lead.id })),
      skipDuplicates: true,
    });
    await tx.campaignSender.deleteMany({ where: { campaignId } });
    await tx.attachment.updateMany({ where: { campaignId }, data: { userId: toWorkspace } });
    await tx.campaign.update({
      where: { id: campaignId },
      data: {
        userId: toWorkspace,
        idempotencyKey: randomUUID(),
        archivedAt: null,
        options: { ...readOptions(campaign.options), signatureId: null },
        recipientCount: targets.length,
      },
    });
    return targets.length;
  });
  return { id: campaignId, workspaceId: toWorkspace, leads };
}
