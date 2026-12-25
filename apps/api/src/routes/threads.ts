import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam, pageQuery, skipTake } from '../http/pagination.js';
import { isOpportunityTag } from '../domain/replyIntent.js';
import { sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { atLeast, ROLE_DENIED } from '../lib/roles.js';
import { emailQueue } from '../queues/emailQueue.js';
import { accountSettings, type AccountSettings } from '../services/accountSettings.js';
import { recordAudit } from '../services/audit.js';
import { dealFromTag } from '../services/deals.js';
import { hubspotFromTag } from '../services/hubspot.js';
import { sendReply } from '../services/inbox.js';
import { importLeads } from '../services/leads.js';

/** The Onebox: one conversation list for all connected mailboxes. */
const router = Router();

const OPEN = { archived: false, done: false } satisfies Prisma.ThreadWhereInput;
const FOLDERS = {
  inbox: { ...OPEN, automatic: false },
  unread: { ...OPEN, unread: true },
  awaiting: { ...OPEN, lastDirection: 'OUTBOUND' },
  done: { done: true },
  /** Conversations that got an answer from the Onebox. */
  sent: { emails: { some: { status: 'SENT' } } },
  drafts: { draft: { not: null } },
  automated: { automatic: true, archived: false },
  archive: { archived: true },
  reminders: { remindAt: { not: null } },
  scheduled: { emails: { some: { status: 'SCHEDULED' } } },
  /** AI answers waiting for a person, and conversations AI passed to a person. */
  approvals: { replyDrafts: { some: { status: { in: ['PENDING', 'HANDOFF'] } } } },
} satisfies Record<string, Prisma.ThreadWhereInput>;
const folderNames = Object.keys(FOLDERS) as [keyof typeof FOLDERS, ...(keyof typeof FOLDERS)[]];

const ids = z
  .string()
  .max(4000)
  .transform((value) => value.split(',').filter(Boolean))
  .optional();
const listQuery = z.object({
  ...pageQuery,
  folder: z.enum(folderNames).default('inbox'),
  primary: z.enum(['true', 'false']).optional(),
  tag: z.string().max(40).optional(),
  q: z.string().trim().max(200).optional(),
  senderIds: ids,
  campaignIds: ids,
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = listQuery.parse(req.query);
    const like = query.q ? { contains: query.q, mode: 'insensitive' as const } : null;
    const where: Prisma.ThreadWhereInput = {
      userId: req.userId!,
      ...FOLDERS[query.folder],
      ...(query.primary ? { primary: query.primary === 'true' } : {}),
      ...(query.tag ? { tag: query.tag } : {}),
      ...(query.senderIds?.length ? { senderId: { in: query.senderIds } } : {}),
      ...(query.campaignIds?.length ? { campaignId: { in: query.campaignIds } } : {}),
      ...(query.from || query.to ? { lastMessageAt: { gte: query.from, lt: query.to } } : {}),
      ...(like
        ? {
            OR: [
              { contactEmail: like },
              { contactName: like },
              { subject: like },
              { messages: { some: { text: like } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      prisma.thread.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
        ...skipTake(query),
        include: { sender: { select: { email: true } } },
      }),
      prisma.thread.count({ where }),
    ]);
    res.json({ items, total, page: query.page, limit: query.limit });
  }),
);

router.get(
  '/counts',
  asyncHandler(async (req, res) => {
    const entries = await Promise.all(
      folderNames.map(async (folder) => [
        folder,
        await prisma.thread.count({
          where: {
            userId: req.userId!,
            ...FOLDERS[folder],
            ...(folder === 'inbox' ? { unread: true } : {}),
          },
        }),
      ]),
    );
    res.json(Object.fromEntries(entries));
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const thread = await prisma.thread.findFirst({
      where: { id, userId: req.userId! },
      include: {
        sender: { select: { id: true, email: true, displayName: true } },
        messages: { orderBy: { sentAt: 'asc' } },
        campaignLead: { include: { lead: true, campaign: { select: { id: true, name: true } } } },
        lead: true,
        deal: true,
        replyDrafts: {
          where: { status: { in: ['PENDING', 'HANDOFF'] } },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!thread) throw new HttpError(404, 'Conversation not found');
    const { messages, ...rest } = thread;
    const emails = await prisma.email.findMany({
      where: {
        userId: req.userId!,
        status: { in: ['SENT', 'SCHEDULED', 'PROCESSING', 'FAILED'] },
        OR: [
          { threadId: id },
          ...(thread.campaignLeadId ? [{ campaignLeadId: thread.campaignLeadId }] : []),
          ...(thread.campaignId && !thread.campaignLeadId
            ? [{ campaignId: thread.campaignId, recipient: thread.contactEmail }]
            : []),
        ],
      },
      include: { sender: true, campaign: { select: { body: true } } },
      orderBy: { scheduledAt: 'asc' },
    });
    const timeline = [
      ...messages.map((row) => ({
        id: row.id,
        direction: 'INBOUND' as const,
        from: row.fromEmail,
        fromName: row.fromName,
        to: row.toEmail,
        subject: row.subject,
        html: row.html,
        text: row.text,
        at: row.sentAt,
        status: 'RECEIVED',
      })),
      ...emails.map((row) => ({
        id: row.id,
        direction: 'OUTBOUND' as const,
        from: row.sender.email,
        fromName: row.sender.displayName ?? '',
        to: row.recipient,
        subject: row.subject,
        html: sanitizeEmailHtml(row.body ?? row.campaign.body ?? ''),
        text: '',
        at: row.sentAt ?? row.scheduledAt,
        status: row.status as string,
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());
    res.json({ ...rest, timeline });
  }),
);

const patchSchema = z.object({
  unread: z.boolean().optional(),
  done: z.boolean().optional(),
  archived: z.boolean().optional(),
  primary: z.boolean().optional(),
  tag: z.string().trim().min(1).max(40).nullable().optional(),
  remindAt: z.string().datetime({ offset: true }).nullable().optional(),
  draft: z.string().max(100_000).nullable().optional(),
});

const settingsOf = async (userId: string) =>
  accountSettings.parse((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).settings);

async function change(userId: string, threadIds: string[], body: z.infer<typeof patchSchema>) {
  const result = await prisma.thread.updateMany({
    where: { id: { in: threadIds }, userId },
    data: { ...body, ...(body.draft ? { draft: sanitizeEmailHtml(body.draft) } : {}) },
  });
  if (!result.count) throw new HttpError(404, 'Conversation not found');
  if (body.tag !== undefined) {
    const rows = await prisma.thread.findMany({
      where: { id: { in: threadIds }, userId, campaignLeadId: { not: null } },
      select: { campaignLeadId: true },
    });
    const settings = await settingsOf(userId);
    await prisma.campaignLead.updateMany({
      where: { id: { in: rows.map((row) => row.campaignLeadId!) } },
      data: { opportunity: isOpportunityTag(body.tag, settings.positiveTags) },
    });
    for (const id of threadIds) {
      await dealFromTag(userId, id, body.tag, settings);
      await hubspotFromTag(userId, id, body.tag, settings);
    }
  }
  return result.count;
}

router.patch(
  '/',
  asyncHandler(async (req, res) => {
    const body = z
      .object({ ids: z.array(z.string().cuid()).min(1).max(200), change: patchSchema })
      .parse(req.body);
    res.json({ changed: await change(req.userId!, body.ids, body.change) });
  }),
);

/**
 * Renames a tag everywhere: the tag list, its colour and meaning, and every
 * conversation that has it. Changes workspace settings, so admins only.
 */
router.post(
  '/tags/rename',
  asyncHandler(async (req, res) => {
    if (!atLeast(req.role!, 'ADMIN')) throw new HttpError(403, ROLE_DENIED, 'ROLE_FORBIDDEN');
    const { from, to } = z
      .object({ from: z.string().trim().min(1).max(40), to: z.string().trim().min(1).max(40) })
      .parse(req.body);
    const userId = req.userId!;
    const settings = await settingsOf(userId);
    if (!settings.tags.includes(from)) throw new HttpError(404, 'Tag not found');
    if (from !== to && settings.tags.some((tag) => tag.toLowerCase() === to.toLowerCase())) {
      throw new HttpError(409, 'A tag with this name already exists.');
    }
    const swap = (list: string[]) => list.map((tag) => (tag === from ? to : tag));
    const rekey = <T>(map: Record<string, T>) =>
      Object.fromEntries(
        Object.entries(map).map(([key, value]) => [key === from ? to : key, value]),
      );
    const next: AccountSettings = {
      ...settings,
      tags: swap(settings.tags),
      positiveTags: swap(settings.positiveTags),
      meetingTags: swap(settings.meetingTags),
      tagColors: rekey(settings.tagColors),
      tagStages: rekey(settings.tagStages),
    };
    const [, renamed] = await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { settings: next } }),
      prisma.thread.updateMany({ where: { userId, tag: from }, data: { tag: to } }),
    ]);
    await recordAudit(req, 'tag.renamed', { from, to });
    res.json({ renamed: renamed.count });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await change(req.userId!, [id], patchSchema.parse(req.body));
    res.json({ id });
  }),
);

router.post(
  '/:id/reply',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        body: z.string().min(1).max(100_000),
        sendAt: z.string().datetime({ offset: true }).optional(),
        idempotencyKey: z.string().min(8).max(100),
      })
      .parse(req.body);
    res.status(202).json(await sendReply(req.userId!, id, body));
  }),
);

/**
 * Links the conversation to a lead (I29): an existing lead, or a new one made
 * from the contact. The lead panel and the pipeline use the link.
 */
router.post(
  '/:id/lead',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .union([z.object({ leadId: z.string().cuid() }), z.object({ create: z.literal(true) })])
      .parse(req.body);
    const userId = req.userId!;
    const thread = await prisma.thread.findFirst({ where: { id, userId } });
    if (!thread) throw new HttpError(404, 'Conversation not found');
    let leadId: string;
    if ('leadId' in body) {
      const lead = await prisma.lead.findFirst({ where: { id: body.leadId, userId } });
      if (!lead) throw new HttpError(404, 'Lead not found');
      leadId = lead.id;
    } else {
      const [firstName = '', ...rest] = thread.contactName.trim().split(/\s+/);
      const made = await importLeads(userId, [
        { email: thread.contactEmail, firstName, lastName: rest.join(' ') },
      ]);
      if (!made.leadIds[0]) throw new HttpError(400, 'This address cannot be a lead.');
      leadId = made.leadIds[0];
    }
    await prisma.thread.update({ where: { id }, data: { leadId } });
    await prisma.deal.updateMany({ where: { threadId: id, leadId: null }, data: { leadId } });
    res.json({ id, leadId });
  }),
);

router.delete(
  '/:id/lead',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.thread.updateMany({
      where: { id, userId: req.userId! },
      data: { leadId: null },
    });
    if (!result.count) throw new HttpError(404, 'Conversation not found');
    res.status(204).end();
  }),
);

/** Cancels a scheduled reply that is not sent yet. */
router.delete(
  '/:id/replies/:emailId',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const emailId = z.string().cuid().parse(req.params.emailId);
    const result = await prisma.email.updateMany({
      where: { id: emailId, threadId: id, userId: req.userId!, status: 'SCHEDULED' },
      data: { status: 'CANCELLED', errorMessage: 'Cancelled by the user.' },
    });
    if (!result.count) throw new HttpError(409, 'This reply cannot be cancelled now.');
    await emailQueue.remove(emailId).catch(() => undefined);
    res.status(204).end();
  }),
);

export default router;
