import { type CampaignLeadStatus, type Email, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { env } from '../config/env.js';
import { type CampaignOptions, readOptions, readSchedule } from '../domain/campaignConfig.js';
import { renderBody, renderSubject } from '../domain/personalize.js';
import { localDay, nextSendTime, startOfNextDay } from '../domain/sendWindow.js';
import { chooseVariant, type VariantStats } from '../domain/variants.js';
import { HttpError } from '../http/errors.js';
import { htmlToText, sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { emailQueue, enqueueDeliveries, enqueueSearchSync } from '../queues/emailQueue.js';
import { emitWebhook, inBackground, notify } from './activity.js';
import { resetCampaignSlots } from './campaignGap.js';
import { releaseDaily } from './dailyQuota.js';
import { releaseQuota } from './deliveryGate.js';

const DAY_MS = 86_400_000;
const LAUNCH_TX_MS = 60_000;
const BOUNCE_SAMPLE = 50;

/** One key per lead and step, so no path can create the same step twice. */
const stepKey = (campaignLeadId: string, position: number) =>
  createHash('sha256').update(`${campaignLeadId}\0step:${position}`).digest('hex');

const stepsInclude = {
  steps: {
    orderBy: { position: 'asc' },
    include: { variants: { where: { enabled: true }, orderBy: { position: 'asc' } } },
  },
} satisfies Prisma.CampaignInclude;

async function variantStats(
  tx: Prisma.TransactionClient,
  variantIds: string[],
  metric: CampaignOptions['autoOptimize'],
): Promise<VariantStats[] | undefined> {
  if (metric === 'off' || variantIds.length < 2) return undefined;
  const field = { reply: 'repliedAt', open: 'openedAt', click: 'clickedAt' } as const;
  const base = { variantId: { in: variantIds }, status: 'SENT' as const };
  const [sent, wins] = await Promise.all([
    tx.email.groupBy({ by: ['variantId'], where: base, _count: { _all: true } }),
    tx.email.groupBy({
      by: ['variantId'],
      where: { ...base, [field[metric]]: { not: null } },
      _count: { _all: true },
    }),
  ]);
  return variantIds.map((id) => ({
    id,
    sent: sent.find((row) => row.variantId === id)?._count._all ?? 0,
    wins: wins.find((row) => row.variantId === id)?._count._all ?? 0,
  }));
}

/** Creates step-one emails for every lead that waits. Safe to repeat. */
async function schedulePendingLeads(
  tx: Prisma.TransactionClient,
  campaignId: string,
  now: Date,
): Promise<string[]> {
  const campaign = await tx.campaign.findUniqueOrThrow({
    where: { id: campaignId },
    include: { ...stepsInclude, senders: { include: { sender: true } } },
  });
  const pending = await tx.campaignLead.findMany({
    where: { campaignId, status: 'PENDING' },
    include: { lead: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!pending.length) return [];
  const first = campaign.steps[0];
  const senders = campaign.senders.map((row) => row.sender).filter((sender) => sender.active);
  if (!first?.variants.length || !senders.length) {
    throw new HttpError(422, 'Add an email step and an active account first.', 'NOT_READY');
  }

  const schedule = readSchedule(campaign.schedule);
  const options = readOptions(campaign.options);
  const gapMs = Math.max(schedule.gapMinutes * 60_000, env.MIN_SEND_INTERVAL_MS);
  const perDay = Math.min(options.dailyLimit, options.maxNewLeadsPerDay ?? Infinity);
  const planned = new Map<string, number>();
  // Leads added later continue after the emails that already wait.
  const waiting = await tx.email.findMany({
    where: { campaignId, status: 'SCHEDULED', stepPosition: 0 },
    select: { senderId: true, scheduledAt: true },
  });
  for (const row of waiting) {
    const day = localDay(row.scheduledAt, schedule.timezone);
    planned.set(day, (planned.get(day) ?? 0) + 1);
  }
  const cursors = senders.map((sender) => {
    const last = Math.max(
      0,
      ...waiting.filter((row) => row.senderId === sender.id).map((row) => +row.scheduledAt),
    );
    return new Date(Math.max(now.getTime(), last ? last + gapMs : 0));
  });
  const emails: Prisma.EmailCreateManyInput[] = [];

  for (const [index, row] of pending.entries()) {
    const slot = index % senders.length;
    const sender = senders[slot]!;
    let at = nextSendTime(schedule, cursors[slot]!);
    while (at && (planned.get(localDay(at, schedule.timezone)) ?? 0) >= perDay) {
      at = nextSendTime(schedule, startOfNextDay(at, schedule.timezone));
    }
    if (!at) {
      throw new HttpError(
        422,
        'The schedule ends before every lead gets the first email. Move the end date or raise the daily limit.',
        'SCHEDULE_TOO_SHORT',
      );
    }
    const day = localDay(at, schedule.timezone);
    planned.set(day, (planned.get(day) ?? 0) + 1);
    cursors[slot] = new Date(at.getTime() + gapMs);
    const variant = chooseVariant(first.variants, `${row.id}:0`)!;
    emails.push({
      userId: campaign.userId,
      senderId: sender.id,
      campaignId,
      campaignLeadId: row.id,
      stepPosition: 0,
      variantId: variant.id,
      recipient: row.lead.email,
      subject: renderSubject(variant.subject, row.lead),
      body: sanitizeEmailHtml(renderBody(variant.body, row.lead)),
      scheduledAt: at,
      idempotencyKey: stepKey(row.id, 0),
    });
  }
  await tx.email.createMany({ data: emails, skipDuplicates: true });
  for (const [slot, sender] of senders.entries()) {
    const ids = pending.filter((_, index) => index % senders.length === slot).map((row) => row.id);
    await tx.campaignLead.updateMany({
      where: { id: { in: ids }, status: 'PENDING' },
      data: { status: 'ACTIVE', senderId: sender.id },
    });
  }
  await tx.campaign.update({
    where: { id: campaignId },
    data: { recipientCount: await tx.campaignLead.count({ where: { campaignId } }) },
  });
  await tx.$executeRaw`
    INSERT INTO "SearchOutbox" ("emailId")
    SELECT "id" FROM "Email" WHERE "campaignId" = ${campaignId} AND "status" = 'SCHEDULED'
    ON CONFLICT DO NOTHING`;
  const created = await tx.email.findMany({
    where: {
      campaignLeadId: { in: pending.map((row) => row.id) },
      stepPosition: 0,
      status: 'SCHEDULED',
    },
    select: { id: true },
  });
  return created.map((row) => row.id);
}

/** Removes a finished or stale job first: BullMQ ignores an add with a known job ID. */
export async function publishScheduled(campaignId: string, ids?: string[]): Promise<void> {
  const rows = await prisma.email.findMany({
    where: { campaignId, status: 'SCHEDULED', ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, scheduledAt: true },
  });
  // A job that runs right now is locked and cannot be removed. It sees the new state itself.
  await Promise.allSettled(rows.map((row) => emailQueue.remove(row.id)));
  await enqueueDeliveries(rows);
}

export function assertLaunchable(campaign: {
  steps: Array<{ position: number; variants: Array<{ subject: string; body: string }> }>;
  senders: unknown[];
  leads: number;
}): void {
  const problems = [
    !campaign.leads && 'Add at least one lead.',
    !campaign.senders.length && 'Choose at least one email account.',
    !campaign.steps.length && 'Add at least one email step.',
    ...campaign.steps.flatMap((step) => [
      !step.variants.length && `Step ${step.position + 1} has no active variant.`,
      step.position === 0 &&
        step.variants.some((variant) => !variant.subject.trim()) &&
        'Step 1 needs a subject.',
      step.variants.some((variant) => !htmlToText(variant.body)) &&
        `Step ${step.position + 1} has an empty message.`,
    ]),
  ].filter((value): value is string => Boolean(value));
  if (problems.length) throw new HttpError(422, problems.join(' '), 'NOT_READY');
}

/** Starts a draft, or continues a paused or completed campaign. */
export async function activateCampaign(campaignId: string, now = new Date()): Promise<void> {
  const activated = await prisma.$transaction(
    async (tx) => {
      const changed = await tx.campaign.updateMany({
        where: { id: campaignId, kind: 'SEQUENCE', status: { not: 'ACTIVE' } },
        data: { status: 'ACTIVE', pausedReason: null },
      });
      if (!changed.count) return null;
      const campaign = await tx.campaign.findUniqueOrThrow({
        where: { id: campaignId },
        include: { ...stepsInclude, senders: true, _count: { select: { leads: true } } },
      });
      assertLaunchable({ ...campaign, leads: campaign._count.leads });
      const firstBody = campaign.steps[0]!.variants[0]!;
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          launchedAt: campaign.launchedAt ?? now,
          startsAt: campaign.startsAt ?? now,
          subject: firstBody.subject,
          preview: htmlToText(firstBody.body).replace(/\s+/g, ' ').slice(0, 140),
        },
      });
      await schedulePendingLeads(tx, campaignId, now);
      return campaign;
    },
    { timeout: LAUNCH_TX_MS, maxWait: 10_000 },
  );
  if (!activated) return;
  await resetCampaignSlots(
    activated.userId,
    campaignId,
    activated.senders.map((row) => row.senderId),
  );
  await publishScheduled(campaignId);
  // Every lead can be finished already, for example after replies during a pause.
  await completeIfDone(campaignId);
}

/** Schedules leads that were added after the launch. */
export async function scheduleNewLeads(campaignId: string, now = new Date()): Promise<void> {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (campaign?.status !== 'ACTIVE') return;
  const ids = await prisma.$transaction(
    async (tx) => {
      // Two parallel imports must not both plan the same pending leads.
      await tx.$executeRaw`SELECT 1 FROM "Campaign" WHERE "id" = ${campaignId} FOR UPDATE`;
      return schedulePendingLeads(tx, campaignId, now);
    },
    { timeout: LAUNCH_TX_MS, maxWait: 10_000 },
  );
  if (ids.length) await publishScheduled(campaignId, ids);
}

export async function pauseCampaign(campaignId: string, reason?: string): Promise<boolean> {
  const changed = await prisma.campaign.updateMany({
    where: { id: campaignId, status: 'ACTIVE' },
    data: { status: 'PAUSED', pausedReason: reason ?? null },
  });
  if (!changed.count) return false;
  const waiting = await prisma.email.findMany({
    where: { campaignId, status: 'SCHEDULED' },
    select: { id: true, userId: true, senderId: true, campaignId: true },
  });
  await Promise.allSettled(waiting.map((row) => emailQueue.remove(row.id)));
  await releaseQuota(waiting.map((row) => ({ ...row, emailId: row.id }))).catch(() => undefined);
  await releaseDaily(waiting.map((row) => row.id));
  return true;
}

/** Applies edited text to emails that are not sent yet. */
export async function rerenderPending(campaignId: string): Promise<void> {
  const variants = await prisma.stepVariant.findMany({
    where: { step: { campaignId }, enabled: true },
    include: { step: true },
    orderBy: { position: 'asc' },
  });
  const emails = await prisma.email.findMany({
    where: { campaignId, status: 'SCHEDULED', campaignLeadId: { not: null } },
    include: { campaignLead: { include: { lead: true } } },
  });
  for (const email of emails) {
    const options = variants.filter((variant) => variant.step.position === email.stepPosition);
    const variant =
      options.find((row) => row.id === email.variantId) ??
      chooseVariant(options, `${email.campaignLeadId}:${email.stepPosition}`);
    if (!email.campaignLead) continue;
    if (!variant) {
      // The step was deleted, so its old text must not go out.
      await stopLeads({ id: email.campaignLead.id }, 'COMPLETED', 'The step was removed.');
      continue;
    }
    const subject = renderSubject(variant.subject, email.campaignLead.lead);
    await prisma.email.updateMany({
      where: { id: email.id, status: 'SCHEDULED' },
      data: {
        variantId: variant.id,
        // An empty follow-up subject keeps the "Re:" subject made at scheduling time.
        ...(subject ? { subject } : {}),
        body: sanitizeEmailHtml(renderBody(variant.body, email.campaignLead.lead)),
      },
    });
  }
}

/**
 * Runs inside the transaction that marks a step SENT. The next step is thus
 * created exactly when the previous one is recorded: a crash loses neither,
 * and the unique step key makes a repeat harmless.
 */
export async function advanceSequence(
  tx: Prisma.TransactionClient,
  email: Pick<Email, 'id' | 'campaignLeadId' | 'stepPosition' | 'subject'>,
  messageId: string,
  sentAt: Date,
): Promise<void> {
  if (!email.campaignLeadId || email.stepPosition === null) return;
  const position = email.stepPosition;
  const row = await tx.campaignLead.update({
    where: { id: email.campaignLeadId },
    data: { stepsSent: position + 1, lastContactedAt: sentAt },
    include: { lead: true, campaign: { include: stepsInclude } },
  });
  const options = readOptions(row.campaign.options);
  if (row.status !== 'ACTIVE' && !(row.status === 'REPLIED' && !options.stopOnReply)) return;

  const step = row.campaign.steps.find((item) => item.position === position + 1);
  const dueAt = new Date(sentAt.getTime() + (step?.waitDays ?? 0) * DAY_MS);
  const at = step?.variants.length
    ? nextSendTime(readSchedule(row.campaign.schedule), dueAt)
    : null;
  if (!step || !at || !row.senderId) {
    await tx.campaignLead.updateMany({
      where: { id: row.id, status: 'ACTIVE' },
      data: { status: 'COMPLETED' },
    });
    return;
  }
  const ids = step.variants.map((variant) => variant.id);
  const variant = chooseVariant(
    step.variants,
    `${row.id}:${step.position}`,
    await variantStats(tx, ids, options.autoOptimize),
  )!;
  const subject = renderSubject(variant.subject, row.lead);
  await tx.email.createMany({
    skipDuplicates: true,
    data: [
      {
        userId: row.campaign.userId,
        senderId: row.senderId,
        campaignId: row.campaignId,
        campaignLeadId: row.id,
        stepPosition: step.position,
        variantId: variant.id,
        recipient: row.lead.email,
        subject: subject || `Re: ${email.subject.replace(/^(re:\s*)+/i, '')}`,
        // Same subject line means same thread; a new subject starts a new one.
        inReplyTo: subject ? null : messageId,
        body: sanitizeEmailHtml(renderBody(variant.body, row.lead)),
        scheduledAt: at,
        idempotencyKey: stepKey(row.id, step.position),
      },
    ],
  });
}

/** Queues the follow-up that advanceSequence stored, after its transaction commits. */
export async function publishNextStep(
  email: Pick<Email, 'campaignLeadId' | 'stepPosition'>,
): Promise<void> {
  if (!email.campaignLeadId || email.stepPosition === null) return;
  const next = await prisma.email.findFirst({
    where: {
      campaignLeadId: email.campaignLeadId,
      stepPosition: email.stepPosition + 1,
      status: 'SCHEDULED',
    },
    select: { id: true, scheduledAt: true },
  });
  if (!next) return;
  await enqueueDeliveries([next]);
  await enqueueSearchSync([next.id]);
}

export interface StoppedLeads {
  emails: Array<{ id: string; userId: string; senderId: string; campaignId: string }>;
  campaignIds: string[];
}

/** Database half of a stop. Callers can run it inside their own transaction. */
export async function stopLeadsIn(
  tx: Prisma.TransactionClient,
  where: Prisma.CampaignLeadWhereInput,
  status: CampaignLeadStatus,
  message: string,
): Promise<StoppedLeads> {
  const rows = await tx.campaignLead.findMany({
    where: { ...where, status: { in: ['PENDING', 'ACTIVE', 'REPLIED'] } },
    select: { id: true, campaignId: true },
  });
  if (!rows.length) return { emails: [], campaignIds: [] };
  const ids = rows.map((row) => row.id);
  await tx.campaignLead.updateMany({ where: { id: { in: ids } }, data: { status } });
  const emails = await tx.email.findMany({
    where: { campaignLeadId: { in: ids }, status: 'SCHEDULED' },
    select: { id: true, userId: true, senderId: true, campaignId: true },
  });
  await tx.email.updateMany({
    where: { id: { in: emails.map((row) => row.id) }, status: 'SCHEDULED' },
    data: { status: 'CANCELLED', errorMessage: message },
  });
  return { emails, campaignIds: [...new Set(rows.map((row) => row.campaignId))] };
}

/** Queue half of a stop. If it is lost, the worker finds the rows CANCELLED and skips them. */
export async function cleanUpStopped({ emails, campaignIds }: StoppedLeads): Promise<void> {
  const ids = emails.map((row) => row.id);
  if (ids.length) {
    await Promise.allSettled(ids.map((id) => emailQueue.remove(id)));
    await releaseQuota(emails.map((row) => ({ ...row, emailId: row.id }))).catch(() => undefined);
    await releaseDaily(ids);
    await enqueueSearchSync(ids);
  }
  for (const id of campaignIds) await completeIfDone(id);
}

/** Ends a lead's sequence and cancels what is still waiting. */
export async function stopLeads(
  where: Prisma.CampaignLeadWhereInput,
  status: CampaignLeadStatus,
  message: string,
): Promise<void> {
  const stopped = await prisma.$transaction((tx) => stopLeadsIn(tx, where, status, message));
  await cleanUpStopped(stopped);
}

/** Marks a campaign COMPLETED when nothing is left to send. */
export async function completeIfDone(campaignId: string): Promise<void> {
  const changed = await prisma.campaign.updateMany({
    where: {
      id: campaignId,
      kind: { in: ['QUICK', 'SEQUENCE'] },
      status: 'ACTIVE',
      emails: { none: { status: { in: ['SCHEDULED', 'PROCESSING'] } } },
      leads: { none: { status: { in: ['PENDING', 'ACTIVE'] } } },
    },
    data: { status: 'COMPLETED' },
  });
  if (!changed.count) return;
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return;
  const name = campaign.name || campaign.subject;
  logger.info({ event: 'campaign.completed', campaignId });
  inBackground(
    Promise.all([
      emitWebhook(campaign.userId, 'campaign.completed', { campaignId, name }),
      notify(campaign.userId, {
        type: 'campaign.completed',
        title: 'Campaign completed',
        body: name,
        href: `/campaign/${campaignId}`,
      }),
    ]),
    'campaign.completed_event',
  );
}

/** Pauses a campaign when too many addresses bounce. */
export async function applyBounceProtection(campaignId: string): Promise<void> {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (campaign?.kind !== 'SEQUENCE' || campaign.status !== 'ACTIVE') return;
  const options = readOptions(campaign.options);
  if (!options.bounceProtection) return;
  const [sent, bounced] = await Promise.all([
    prisma.email.count({ where: { campaignId, status: 'SENT', bouncedAt: null } }),
    prisma.email.count({ where: { campaignId, bouncedAt: { not: null } } }),
  ]);
  const attempted = sent + bounced;
  const rate = attempted ? (bounced / attempted) * 100 : 0;
  if (attempted < BOUNCE_SAMPLE || rate <= options.bounceThreshold) return;
  const reason = `Bounce rate ${rate.toFixed(1)}% is above ${options.bounceThreshold}%.`;
  if (!(await pauseCampaign(campaignId, reason))) return;
  inBackground(
    Promise.all([
      emitWebhook(campaign.userId, 'campaign.paused', { campaignId, reason }),
      notify(campaign.userId, {
        type: 'campaign.paused',
        title: `${campaign.name} was paused`,
        body: reason,
        href: `/campaign/${campaignId}`,
      }),
    ]),
    'campaign.paused_event',
  );
}
