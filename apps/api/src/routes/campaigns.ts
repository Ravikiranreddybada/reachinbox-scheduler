import type { CampaignKind, Prisma } from '@prisma/client';
import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  addresses,
  isTimeZone,
  optionsSchema,
  readOptions,
  readSchedule,
  scheduleSchema,
} from '../domain/campaignConfig.js';
import { publishEvent } from '../events/publisher.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { orderSteps } from '../domain/branches.js';
import { HttpError } from '../http/errors.js';
import { idList, idParam, pageQuery, skipTake } from '../http/pagination.js';
import { renderSubject } from '../domain/personalize.js';
import { sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { increment } from '../observability/metrics.js';
import { emailQueue, enqueueDeliveries, enqueueSearchSync } from '../queues/emailQueue.js';
import { campaignDefaults } from '../services/accountSettings.js';
import { campaignStats, variantStatsFor } from '../services/analytics.js';
import {
  CAMPAIGN_ACTIONS,
  moveCampaign,
  moveLeads,
  runBulkAction,
  runCampaignAction,
} from '../services/campaignActions.js';
import { composeBody, signatureText } from '../services/campaignBody.js';
import { releaseQuota } from '../services/deliveryGate.js';
import { systemCampaign } from '../services/inbox.js';
import { importLeads, MAX_IMPORT } from '../services/leads.js';
import { recordAudit } from '../services/audit.js';
import { preflight } from '../services/preflight.js';
import {
  activateCampaign,
  completeIfDone,
  rerenderPending,
  scheduleNewLeads,
  stopLeads,
} from '../services/sequence.js';

const router = Router();
const nameSchema = z.string().trim().min(1).max(120);
const listSchema = z.object({
  cursor: z.string().cuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED']).optional(),
  kind: z.enum(['QUICK', 'SEQUENCE']).optional(),
  q: z.string().trim().max(120).optional(),
  tag: z.string().trim().max(40).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  sort: z.enum(['newest', 'oldest', 'name']).default('newest'),
});
const patchSchema = z.object({
  name: nameSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  hourlyLimit: z.number().int().min(1).max(10_000).nullable().optional(),
  archived: z.boolean().optional(),
  schedule: scheduleSchema.optional(),
  options: optionsSchema.optional(),
  senderIds: z.array(z.string().cuid()).max(100).optional(),
});
const MAX_FILES = 5;
/** Many mail servers reject bigger messages. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const fileFields = { id: true, filename: true, contentType: true, size: true } as const;
const stepsSchema = z.object({
  steps: z
    .array(
      z.object({
        waitDays: z.number().int().min(0).max(90).default(2),
        condition: z
          .enum(['ALWAYS', 'OPENED', 'NOT_OPENED', 'CLICKED', 'NOT_CLICKED'])
          .default('ALWAYS'),
        /** "A" is the main path, "B" the branch. */
        branch: z.enum(['A', 'B']).default('A'),
        /** On a main-path step: leads who meet this move to branch B. */
        branchOn: z.enum(['OPENED', 'CLICKED', 'REPLIED']).nullable().default(null),
        cc: addresses,
        bcc: addresses,
        variants: z
          .array(
            z.object({
              id: z.string().cuid().optional(),
              subject: z
                .string()
                .trim()
                .max(998)
                .refine((value) => !/[\r\n]/.test(value), 'Subject must be a single line')
                .default(''),
              body: z.string().max(100_000).default(''),
              enabled: z.boolean().default(true),
              attachmentIds: z.array(z.string().cuid()).max(MAX_FILES).default([]),
            }),
          )
          .min(1)
          .max(26),
      }),
    )
    .max(20),
});
const addLeadsSchema = z
  .object({
    leadIds: z.array(z.string().cuid()).max(MAX_IMPORT).optional(),
    listId: z.string().cuid().optional(),
    rows: z.array(z.record(z.string(), z.unknown())).max(MAX_IMPORT).optional(),
  })
  .refine((value) => [value.leadIds, value.listId, value.rows].filter(Boolean).length === 1, {
    message: 'Send exactly one of leadIds, listId, or rows.',
  });

type Progress = Record<'SCHEDULED' | 'PROCESSING' | 'SENT' | 'FAILED' | 'CANCELLED', number>;
const emptyProgress = (): Progress => ({
  SCHEDULED: 0,
  PROCESSING: 0,
  SENT: 0,
  FAILED: 0,
  CANCELLED: 0,
});

async function progressFor(campaignIds: string[]): Promise<Map<string, Progress>> {
  const groups = await prisma.email.groupBy({
    by: ['campaignId', 'status'],
    where: { campaignId: { in: campaignIds } },
    _count: { _all: true },
  });
  const map = new Map<string, Progress>();
  for (const group of groups) {
    const progress = map.get(group.campaignId) ?? emptyProgress();
    progress[group.status] = group._count._all;
    map.set(group.campaignId, progress);
  }
  return map;
}

/** Hidden system campaigns (Onebox replies, placement tests) never show in lists. */
const VISIBLE = { kind: { in: ['QUICK', 'SEQUENCE'] as CampaignKind[] } };
const summarySelect = {
  id: true,
  name: true,
  kind: true,
  status: true,
  pausedReason: true,
  tags: true,
  subject: true,
  recipientCount: true,
  hourlyLimit: true,
  startsAt: true,
  launchedAt: true,
  archivedAt: true,
  createdAt: true,
} satisfies Prisma.CampaignSelect;

const ORDER = {
  newest: [{ createdAt: 'desc' }, { id: 'desc' }],
  oldest: [{ createdAt: 'asc' }, { id: 'asc' }],
  name: [{ name: 'asc' }, { id: 'asc' }],
} satisfies Record<string, Prisma.CampaignOrderByWithRelationInput[]>;

async function owned(id: string, userId: string) {
  const campaign = await prisma.campaign.findFirst({ where: { id, userId, ...VISIBLE } });
  if (!campaign) throw new HttpError(404, 'Campaign not found');
  return campaign;
}

async function ownedSequence(id: string, userId: string) {
  const campaign = await owned(id, userId);
  if (campaign.kind !== 'SEQUENCE') {
    throw new HttpError(409, 'A quick send cannot be edited. Create a campaign instead.');
  }
  return campaign;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = listSchema.parse(req.query);
    const campaigns = await prisma.campaign.findMany({
      where: {
        userId: req.userId!,
        ...VISIBLE,
        ...(query.kind ? { kind: query.kind } : {}),
        ...(query.status ? { status: query.status } : {}),
        archivedAt: query.archived === 'true' ? { not: null } : null,
        ...(query.tag ? { tags: { has: query.tag } } : {}),
        ...(query.q ? { name: { contains: query.q, mode: 'insensitive' } } : {}),
      },
      orderBy: ORDER[query.sort],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      select: summarySelect,
    });
    const hasMore = campaigns.length > query.limit;
    if (hasMore) campaigns.pop();
    const ids = campaigns.map((campaign) => campaign.id);
    const [progress, stats] = await Promise.all([progressFor(ids), campaignStats(ids)]);
    res.json({
      items: campaigns.map((campaign) => ({
        ...campaign,
        // Quick sends made before campaigns had names.
        name: campaign.name || campaign.subject,
        progress: progress.get(campaign.id) ?? emptyProgress(),
        stats: stats.get(campaign.id),
      })),
      nextCursor: hasMore ? campaigns.at(-1)?.id : null,
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name, timezone } = z
      .object({
        name: nameSchema,
        /** The browser's zone. Used until the workspace chooses its own. */
        timezone: z.string().max(60).refine(isTimeZone, 'Unknown time zone').optional(),
      })
      .parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
    const defaults = campaignDefaults.parse(user.settings);
    const campaign = await prisma.campaign.create({
      data: {
        userId: req.userId!,
        name,
        kind: 'SEQUENCE',
        status: 'DRAFT',
        idempotencyKey: randomUUID(),
        payloadHash: 'sequence',
        schedule: scheduleSchema.parse({
          timezone: defaults.timezone === 'UTC' ? (timezone ?? 'UTC') : defaults.timezone,
        }),
        options: optionsSchema.parse({
          cc: defaults.cc,
          bcc: defaults.bcc,
          prospectValue: defaults.opportunityValue,
        }),
      },
      select: summarySelect,
    });
    res.status(201).location(`/api/campaigns/${campaign.id}`).json(campaign);
  }),
);

/** Pause, resume, archive, restore or delete many campaigns. Each one reports its own result. */
router.post(
  '/bulk',
  asyncHandler(async (req, res) => {
    const { action, ids } = z
      .object({ action: z.enum(CAMPAIGN_ACTIONS), ids: z.array(z.string().cuid()).min(1).max(100) })
      .parse(req.body);
    const results = await runBulkAction(req.userId!, ids, action);
    res.json({
      action,
      done: results.filter((row) => row.ok).length,
      failed: results.filter((row) => !row.ok).length,
      results,
    });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const campaign = await prisma.campaign.findFirst({
      where: { id, userId: req.userId!, ...VISIBLE },
      select: {
        ...summarySelect,
        schedule: true,
        options: true,
        senders: { select: { senderId: true } },
        steps: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            waitDays: true,
            condition: true,
            branch: true,
            branchOn: true,
            cc: true,
            bcc: true,
            variants: {
              orderBy: { position: 'asc' },
              select: { id: true, subject: true, body: true, enabled: true, attachmentIds: true },
            },
          },
        },
        _count: { select: { leads: true } },
      },
    });
    if (!campaign) throw new HttpError(404, 'Campaign not found');
    const [progress, stats, variants, files] = await Promise.all([
      progressFor([id]),
      campaignStats([id]),
      variantStatsFor(id),
      prisma.attachment.findMany({ where: { campaignId: id }, select: fileFields }),
    ]);
    const { _count, senders, schedule, options, steps, ...rest } = campaign;
    res.json({
      ...rest,
      steps: steps.map((step) => ({
        ...step,
        variants: step.variants.map(({ attachmentIds, ...variant }) => ({
          ...variant,
          attachments: files.filter((file) => attachmentIds.includes(file.id)),
        })),
      })),
      schedule: readSchedule(schedule),
      options: readOptions(options),
      senderIds: senders.map((row) => row.senderId),
      leadCount: _count.leads,
      progress: progress.get(id) ?? emptyProgress(),
      stats: stats.get(id),
      variantStats: variants,
    });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = patchSchema.parse(req.body);
    const campaign = await owned(id, req.userId!);
    const { senderIds, archived, schedule, options, ...fields } = body;
    if (senderIds || schedule || options) {
      await ownedSequence(id, req.userId!);
      if (campaign.status === 'ACTIVE') {
        throw new HttpError(409, 'Pause the campaign before you change it.', 'CAMPAIGN_ACTIVE');
      }
    }
    if (archived && campaign.status === 'ACTIVE') {
      throw new HttpError(409, 'Pause the campaign before you archive it.', 'CAMPAIGN_ACTIVE');
    }
    if (senderIds) {
      const count = await prisma.sender.count({
        where: { id: { in: senderIds }, userId: req.userId! },
      });
      if (count !== new Set(senderIds).size) throw new HttpError(422, 'Unknown email account.');
    }
    if (
      options?.signatureId &&
      !(await prisma.signature.count({ where: { id: options.signatureId, userId: req.userId! } }))
    ) {
      throw new HttpError(422, 'That signature was not found. Choose another one.');
    }
    await prisma.campaign.update({
      where: { id },
      data: {
        ...fields,
        ...(schedule ? { schedule } : {}),
        ...(options ? { options } : {}),
        ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
        ...(senderIds
          ? {
              senders: {
                deleteMany: {},
                create: [...new Set(senderIds)].map((senderId) => ({ senderId })),
              },
            }
          : {}),
      },
    });
    // Emails that wait already have their body, so a new signature or quote setting is applied to them.
    if (options && campaign.launchedAt) await rerenderPending(id);
    res.json({ id });
  }),
);

/** Replaces all steps. Kept IDs stay the same, so their statistics stay too. */
router.put(
  '/:id/steps',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    // Main-path steps first, so positions go up along each path.
    const steps = orderSteps(stepsSchema.parse(req.body).steps);
    if (steps.length && steps[0]!.branch === 'B') {
      throw new HttpError(422, 'Add a main-path step before the steps of branch B.');
    }
    const campaign = await ownedSequence(id, req.userId!);
    if (campaign.status === 'ACTIVE') {
      throw new HttpError(409, 'Pause the campaign before you change it.', 'CAMPAIGN_ACTIVE');
    }
    const fileIds = [
      ...new Set(steps.flatMap((step) => step.variants.flatMap((item) => item.attachmentIds))),
    ];
    const files = await prisma.attachment.findMany({
      where: {
        id: { in: fileIds },
        userId: req.userId!,
        OR: [{ campaignId: null }, { campaignId: id }],
      },
      select: { id: true, size: true },
    });
    if (files.length !== fileIds.length) {
      throw new HttpError(422, 'An attachment was not found. Upload it again.');
    }
    const sizes = new Map(files.map((file) => [file.id, file.size]));
    for (const variant of steps.flatMap((step) => step.variants)) {
      const total = variant.attachmentIds.reduce((sum, file) => sum + (sizes.get(file) ?? 0), 0);
      if (total > MAX_FILE_BYTES) {
        throw new HttpError(422, 'The files of one email can be up to 10 MB together.');
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.attachment.updateMany({
        where: { id: { in: fileIds }, userId: req.userId! },
        data: { campaignId: id },
      });
      const known = await tx.stepVariant.findMany({
        where: { step: { campaignId: id } },
        select: { id: true },
      });
      const knownIds = new Set(known.map((row) => row.id));
      await tx.sequenceStep.deleteMany({ where: { campaignId: id } });
      for (const [position, step] of steps.entries()) {
        await tx.sequenceStep.create({
          data: {
            campaignId: id,
            position,
            waitDays: position === 0 ? 0 : step.waitDays,
            // Nothing happened before the first email, so a condition has no meaning there.
            condition: position === 0 ? 'ALWAYS' : step.condition,
            branch: step.branch,
            // Only a main-path step leads into the branch.
            branchOn: step.branch === 'A' ? step.branchOn : null,
            cc: step.cc,
            bcc: step.bcc,
            variants: {
              create: step.variants.map((variant, index) => ({
                ...(variant.id && knownIds.has(variant.id) ? { id: variant.id } : {}),
                position: index,
                subject: variant.subject,
                body: sanitizeEmailHtml(variant.body),
                enabled: variant.enabled,
                attachmentIds: variant.attachmentIds,
              })),
            },
          },
        });
      }
      // Files that no step uses any more. An email that is on its way still reads its files.
      if (!(await tx.email.count({ where: { campaignId: id, status: 'PROCESSING' } }))) {
        await tx.attachment.deleteMany({ where: { campaignId: id, id: { notIn: fileIds } } });
      }
    });
    if (campaign.launchedAt) await rerenderPending(id);
    res.json({ id, steps: steps.length });
  }),
);

router.get(
  '/:id/leads',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await owned(id, req.userId!);
    const query = z
      .object({ ...pageQuery, q: z.string().trim().max(200).optional() })
      .parse(req.query);
    const where: Prisma.CampaignLeadWhereInput = {
      campaignId: id,
      ...(query.q ? { lead: { email: { contains: query.q, mode: 'insensitive' } } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.campaignLead.findMany({
        where,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        ...skipTake(query),
        include: { lead: true },
      }),
      prisma.campaignLead.count({ where }),
    ]);
    res.json({ items, total, page: query.page, limit: query.limit });
  }),
);

/** Adds leads by ID, from a list, or from imported rows. Duplicates are ignored. */
router.post(
  '/:id/leads',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const userId = req.userId!;
    const body = addLeadsSchema.parse(req.body);
    await ownedSequence(id, userId);
    const imported = body.rows ? await importLeads(userId, body.rows) : null;
    const ids = imported?.leadIds ?? body.leadIds;
    const leads = await prisma.lead.findMany({
      where: {
        userId,
        ...(ids ? { id: { in: ids } } : { lists: { some: { listId: body.listId! } } }),
      },
      select: { id: true },
    });
    const { count } = await prisma.campaignLead.createMany({
      data: leads.map((lead) => ({ campaignId: id, leadId: lead.id })),
      skipDuplicates: true,
    });
    await scheduleNewLeads(id);
    res.status(201).json({
      added: count,
      alreadyThere: leads.length - count,
      skipped: imported?.skipped ?? 0,
      merged: imported?.merged ?? 0,
    });
  }),
);

router.post(
  '/:id/leads/remove',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { ids } = idList.parse(req.body);
    await ownedSequence(id, req.userId!);
    await stopLeads({ id: { in: ids }, campaignId: id }, 'STOPPED', 'The lead was removed.');
    // Leads that already got an email stay, so the statistics stay correct.
    const removed = await prisma.campaignLead.deleteMany({
      where: {
        id: { in: ids },
        campaignId: id,
        stepsSent: 0,
        emails: { none: { status: { in: ['SENT', 'PROCESSING'] } } },
      },
    });
    res.json({ removed: removed.count, stopped: ids.length - removed.count });
  }),
);

/**
 * Plans skipped leads again, after the person fixed what was missing. Only a
 * lead that never had an email qualifies, so nothing can be sent twice.
 */
router.post(
  '/:id/leads/retry',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { ids } = idList.parse(req.body);
    await ownedSequence(id, req.userId!);
    const retry = { id: { in: ids }, campaignId: id };
    const { count } = await prisma.campaignLead.updateMany({
      where: { ...retry, status: 'STOPPED', stepsSent: 0, emails: { none: {} } },
      data: { status: 'PENDING', stopReason: null },
    });
    if (count) {
      // Every lead can have been skipped, which finished the campaign.
      await prisma.campaign.updateMany({
        where: { id, status: 'COMPLETED' },
        data: { status: 'ACTIVE' },
      });
      await scheduleNewLeads(id);
    }
    const stillSkipped = count
      ? await prisma.campaignLead.count({
          where: { ...retry, status: 'STOPPED', emails: { none: {} } },
        })
      : 0;
    res.json({ retried: count, stillSkipped });
  }),
);

/** Moves leads to another campaign of this workspace. They start there at step 1. */
router.post(
  '/:id/leads/move',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { ids, campaignId } = z
      .object({
        ids: z.array(z.string().cuid()).min(1).max(MAX_IMPORT),
        campaignId: z.string().cuid(),
      })
      .parse(req.body);
    await ownedSequence(id, req.userId!);
    res.json(await moveLeads(req.userId!, id, ids, campaignId));
  }),
);

router.patch(
  '/:id/leads/:leadId',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { opportunity } = z.object({ opportunity: z.boolean() }).parse(req.body);
    await owned(id, req.userId!);
    const result = await prisma.campaignLead.updateMany({
      where: { id: String(req.params.leadId), campaignId: id },
      data: { opportunity },
    });
    if (!result.count) throw new HttpError(404, 'Lead not found');
    res.json({ opportunity });
  }),
);

/** What launch would do: who gets mail, who is skipped and why, and when it ends. Changes nothing. */
router.post(
  '/:id/preflight',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await ownedSequence(id, req.userId!);
    res.json(await preflight(id));
  }),
);

router.post(
  '/:id/launch',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await ownedSequence(id, req.userId!);
    await activateCampaign(id);
    publishEvent(req.userId!, { type: 'campaign.accepted', campaignId: id, count: 0 });
    logger.info({ event: 'campaign.launched', campaignId: id });
    res.json({ id, status: 'ACTIVE' });
  }),
);

router.post(
  '/:id/pause',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await runCampaignAction(await owned(id, req.userId!), 'pause');
    res.json({ id, status: 'PAUSED' });
  }),
);

router.post(
  '/:id/resume',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await runCampaignAction(await owned(id, req.userId!), 'resume');
    res.json({ id, status: 'ACTIVE' });
  }),
);

/** Moves a campaign that was never launched to another workspace of the same person. */
router.post(
  '/:id/move',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { workspaceId } = z.object({ workspaceId: z.string().cuid() }).parse(req.body);
    await ownedSequence(id, req.userId!);
    const moved = await moveCampaign(req.accountId!, req.userId!, id, workspaceId);
    await recordAudit(req, 'campaign.moved_in', { from: req.userId! }, workspaceId, id);
    res.json(moved);
  }),
);

const testSchema = z.object({
  /** Your own address (the default) or one of the workspace's mailboxes. */
  to: z.string().trim().toLowerCase().email().optional(),
  /** A lead of this campaign whose values fill the variables. Defaults to the first one. */
  leadId: z.string().cuid().optional(),
  /** A mailbox of this campaign. Defaults to the first active one. */
  senderId: z.string().cuid().optional(),
  /** The variant of step 1. Defaults to the first enabled one. */
  variantId: z.string().cuid().optional(),
});

/**
 * Sends step 1 to yourself, with a real lead's values filled in. It goes the one
 * normal way (an Email row through processDelivery), so suppression, quotas and
 * the mailbox all apply, but it lives in a hidden test campaign: it changes no
 * lead, no sequence and no campaign numbers. Tracking and the unsubscribe link
 * are left out, because the person is writing to themselves.
 */
router.post(
  '/:id/test',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const userId = req.userId!;
    await ownedSequence(id, userId);
    const input = testSchema.parse(req.body ?? {});
    const [step, campaignLead, link, account] = await Promise.all([
      prisma.sequenceStep.findFirst({
        where: { campaignId: id },
        orderBy: { position: 'asc' },
        include: { variants: { where: { enabled: true }, orderBy: { position: 'asc' } } },
      }),
      prisma.campaignLead.findFirst({
        where: { campaignId: id, ...(input.leadId ? { leadId: input.leadId } : {}) },
        orderBy: { createdAt: 'asc' },
        include: { lead: true },
      }),
      prisma.campaignSender.findFirst({
        where: {
          campaignId: id,
          sender: { active: true, ...(input.senderId ? { id: input.senderId } : {}) },
        },
        include: { sender: true },
      }),
      prisma.user.findUniqueOrThrow({ where: { id: req.accountId! }, select: { email: true } }),
    ]);
    const variant = input.variantId
      ? step?.variants.find((item) => item.id === input.variantId)
      : step?.variants[0];
    if (!step || !variant) throw new HttpError(422, 'Write step 1 first.', 'NO_STEP');
    if (!campaignLead) {
      throw new HttpError(
        422,
        'Add a lead first, so its values can fill the variables.',
        'NO_LEAD',
      );
    }
    if (!link) throw new HttpError(422, 'Choose an active mailbox for this campaign.', 'NO_SENDER');

    const to = input.to ?? account.email;
    // "Yourself" means your own address or one of this workspace's mailboxes.
    if (
      to !== account.email.toLowerCase() &&
      !(await prisma.sender.count({ where: { userId, email: to } }))
    ) {
      throw new HttpError(
        422,
        'Send a test to your own address or to one of your mailboxes.',
        'TEST_RECIPIENT',
      );
    }
    const lead = campaignLead.lead;
    const seed = `test:${randomUUID()}`;
    const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id } });
    const signature = await signatureText(prisma, userId, readOptions(campaign.options));
    const subject = renderSubject(variant.subject, lead, seed) || '(no subject)';
    const testCampaign = await systemCampaign(userId, 'TEST');
    const email = await prisma.email.create({
      data: {
        userId,
        senderId: link.sender.id,
        campaignId: testCampaign.id,
        variantId: variant.id,
        recipient: to,
        subject: `[Test] ${subject}`.slice(0, 998),
        body: composeBody({
          template: variant.body,
          lead,
          seed,
          sender: link.sender,
          signature,
          quote: null,
          timezone: readSchedule(campaign.schedule).timezone,
        }),
        scheduledAt: new Date(),
        idempotencyKey: seed,
      },
      select: { id: true, recipient: true, subject: true, scheduledAt: true },
    });
    await enqueueDeliveries([email]);
    res.status(202).json({
      id: email.id,
      to: email.recipient,
      from: link.sender.email,
      subject: email.subject,
      lead: { id: lead.id, email: lead.email },
    });
  }),
);

/** Copies steps, schedule, options and accounts into a new draft. Leads are not copied. */
router.post(
  '/:id/duplicate',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await ownedSequence(id, req.userId!);
    const source = await prisma.campaign.findUniqueOrThrow({
      where: { id },
      include: { senders: true, attachments: true, steps: { include: { variants: true } } },
    });
    // The copy gets its own files, so deleting one campaign never breaks the other.
    const copies = new Map<string, string>();
    for (const { filename, contentType, size, data, id: fileId } of source.attachments) {
      const file = await prisma.attachment.create({
        data: { userId: req.userId!, filename, contentType, size, data },
        select: { id: true },
      });
      copies.set(fileId, file.id);
    }
    const copy = await prisma.campaign.create({
      data: {
        userId: req.userId!,
        name: `${source.name} (copy)`.slice(0, 120),
        kind: 'SEQUENCE',
        status: 'DRAFT',
        idempotencyKey: randomUUID(),
        payloadHash: 'sequence',
        schedule: readSchedule(source.schedule),
        options: readOptions(source.options),
        tags: source.tags,
        attachments: { connect: [...copies.values()].map((fileId) => ({ id: fileId })) },
        senders: { create: source.senders.map(({ senderId }) => ({ senderId })) },
        steps: {
          create: source.steps.map((step) => ({
            position: step.position,
            waitDays: step.waitDays,
            condition: step.condition,
            branch: step.branch,
            branchOn: step.branchOn,
            cc: step.cc,
            bcc: step.bcc,
            variants: {
              create: step.variants.map(({ position, subject, body, enabled, attachmentIds }) => ({
                position,
                subject,
                body,
                enabled,
                attachmentIds: attachmentIds.flatMap((fileId) => copies.get(fileId) ?? []),
              })),
            },
          })),
        },
      },
      select: summarySelect,
    });
    res.status(201).json(copy);
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await runCampaignAction(await owned(id, req.userId!), 'delete');
    res.status(204).end();
  }),
);

/**
 * Cancels every email of the campaign that no worker has claimed yet.
 * Emails already PROCESSING finish normally; the response says how many.
 */
router.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const userId = req.userId!;
    await owned(id, userId);

    const targets = await prisma.email.findMany({
      where: { campaignId: id, userId, status: 'SCHEDULED' },
      select: { id: true, senderId: true },
    });
    const ids = targets.map((row) => row.id);
    const result = await prisma.email.updateMany({
      where: { id: { in: ids }, status: 'SCHEDULED' },
      data: { status: 'CANCELLED' },
    });
    const removals = await Promise.allSettled(ids.map((emailId) => emailQueue.remove(emailId)));
    const inFlight = await prisma.email.count({ where: { campaignId: id, status: 'PROCESSING' } });

    await releaseQuota(
      targets.map((row) => ({ userId, senderId: row.senderId, campaignId: id, emailId: row.id })),
    ).catch(() => undefined);
    await stopLeads({ campaignId: id }, 'STOPPED', 'The campaign was cancelled.');
    await completeIfDone(id);
    increment('emails_cancelled_total', result.count);
    publishEvent(userId, { type: 'campaign.cancelled', campaignId: id, count: result.count });
    void enqueueSearchSync(ids).catch(() => undefined);
    logger.info({
      event: 'campaign.cancelled',
      campaignId: id,
      cancelled: result.count,
      jobsRemoved: removals.filter((r) => r.status === 'fulfilled').length,
      inFlight,
    });
    res.json({ campaignId: id, cancelled: result.count, inFlight });
  }),
);

export default router;
