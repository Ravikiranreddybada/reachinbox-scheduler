import {
  type CampaignLeadStatus,
  type Email,
  type MailDomain,
  Prisma,
  type StepCondition,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { type CampaignOptions, readOptions, readSchedule } from '../domain/campaignConfig.js';
import {
  branchOf,
  branchProblems,
  type BranchRule,
  firstBranchStep,
  nextStepOf,
} from '../domain/branches.js';
import { renderSubject, templateProblems } from '../domain/personalize.js';
import { leadSchedule, nextSendTime } from '../domain/sendWindow.js';
import { chooseVariant, type VariantStats } from '../domain/variants.js';
import { HttpError } from '../http/errors.js';
import { htmlToText } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { emailQueue, enqueueDeliveries, enqueueSearchSync } from '../queues/emailQueue.js';
import { emitWebhook, inBackground, notify } from './activity.js';
import { composeBody, quotedEmail, signatureText } from './campaignBody.js';
import { resetCampaignSlots } from './campaignGap.js';
import { releaseDaily } from './dailyQuota.js';
import { releaseQuota } from './deliveryGate.js';
import { checkLeads } from './leadChecks.js';
import { domainFacts, domainOf } from './mailDomains.js';

export const DAY_MS = 86_400_000;
const LAUNCH_TX_MS = 60_000;
const BOUNCE_SAMPLE = 50;

/** One key per lead and step, so no path can create the same step twice. */
const stepKey = (campaignLeadId: string, position: number) =>
  createHash('sha256').update(`${campaignLeadId}\0step:${position}`).digest('hex');

export const stepsInclude = {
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

/** The seed of one email's wording, so an edit or a retry keeps the same choices. */
const seedOf = (campaignLeadId: string, position: number) => `${campaignLeadId}:${position}`;

/** DNS facts for the options that need them. Read before the transaction, because DNS is slow. */
export async function factsFor(campaignId: string): Promise<Map<string, MailDomain>> {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { senders: { include: { sender: true } } },
  });
  const options = readOptions(campaign?.options);
  const needed = options.matchProvider || options.skipUndeliverable || options.skipProviders.length;
  if (!campaign || !needed) return new Map();
  const leads = await prisma.campaignLead.findMany({
    where: { campaignId, status: 'PENDING' },
    select: { lead: { select: { email: true } } },
  });
  return domainFacts([
    ...campaign.senders.map((row) => row.sender.email),
    ...leads.map((row) => row.lead.email),
  ]);
}

export { planFirstSends, type PlannedSend } from '../domain/firstSends.js';
import { planFirstSends } from '../domain/firstSends.js';

/** Creates step-one emails for every lead that waits. Safe to repeat. */
async function schedulePendingLeads(
  tx: Prisma.TransactionClient,
  campaignId: string,
  now: Date,
  facts: Map<string, MailDomain>,
): Promise<string[]> {
  const campaign = await tx.campaign.findUniqueOrThrow({
    where: { id: campaignId },
    include: { ...stepsInclude, senders: { include: { sender: true } } },
  });
  const waitingLeads = await tx.campaignLead.findMany({
    where: { campaignId, status: 'PENDING' },
    include: { lead: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (!waitingLeads.length) return [];
  const first = campaign.steps[0];
  const senders = campaign.senders.map((row) => row.sender).filter((sender) => sender.active);
  if (!first?.variants.length || !senders.length) {
    throw new HttpError(422, 'Add an email step and an active account first.', 'NOT_READY');
  }

  const schedule = readSchedule(campaign.schedule);
  const options = readOptions(campaign.options);
  // The same checks preflight shows: skipped leads stop here, with their reason.
  const skipped = await checkLeads(tx, campaign, waitingLeads, facts);
  // One update per distinct reason keeps a launch of thousands of leads fast.
  const groups = new Map<string, { status: CampaignLeadStatus; message: string; ids: string[] }>();
  for (const row of skipped.values()) {
    const key = `${row.leadStatus}\0${row.message}`;
    const group = groups.get(key) ?? { status: row.leadStatus, message: row.message, ids: [] };
    group.ids.push(row.campaignLeadId);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    await tx.campaignLead.updateMany({
      where: { id: { in: group.ids }, status: 'PENDING' },
      data: { status: group.status, stopReason: group.message },
    });
  }
  const undeliverable = [...skipped.values()].filter((row) => row.reason === 'undeliverable');
  if (undeliverable.length) {
    await tx.lead.updateMany({
      where: { id: { in: undeliverable.map((row) => row.leadId) } },
      data: {
        emailCheck: 'INVALID',
        emailCheckNote: 'This domain cannot receive email.',
        emailCheckedAt: now,
      },
    });
  }
  const pending = waitingLeads.filter((row) => !skipped.has(row.id));
  if (!pending.length) return [];
  // Leads added later continue after the emails that already wait.
  const waiting = await tx.email.findMany({
    where: { campaignId, status: 'SCHEDULED', stepPosition: 0 },
    select: { senderId: true, scheduledAt: true },
  });
  const plan = planFirstSends({
    senders,
    leads: pending.map((row) => ({
      id: row.id,
      email: row.lead.email,
      custom: row.lead.custom,
      location: row.lead.location,
    })),
    schedule,
    options,
    waiting,
    now,
    providerFor: (email) => facts.get(domainOf(email))?.provider,
  });
  if (!plan.ok) {
    throw new HttpError(
      422,
      'The schedule ends before every lead gets the first email. Move the end date or raise the daily limit.',
      'SCHEDULE_TOO_SHORT',
    );
  }
  const signature = await signatureText(tx, campaign.userId, options);
  const emails: Prisma.EmailCreateManyInput[] = [];
  const slotLeads = senders.map((): string[] => []);
  const byId = new Map(pending.map((row) => [row.id, row]));
  for (const { leadId: id, slot, at } of plan.sends) {
    const row = byId.get(id)!;
    slotLeads[slot]!.push(row.id);
    const sender = senders[slot]!;
    const variant = chooseVariant(first.variants, `${row.id}:0`)!;
    emails.push({
      userId: campaign.userId,
      senderId: sender.id,
      campaignId,
      campaignLeadId: row.id,
      stepPosition: 0,
      variantId: variant.id,
      recipient: row.lead.email,
      subject: renderSubject(variant.subject, row.lead, seedOf(row.id, 0)),
      body: composeBody({
        template: variant.body,
        lead: row.lead,
        seed: seedOf(row.id, 0),
        sender,
        signature,
        quote: null,
        timezone: schedule.timezone,
      }),
      scheduledAt: at,
      idempotencyKey: stepKey(row.id, 0),
    });
  }
  await tx.email.createMany({ data: emails, skipDuplicates: true });
  for (const [slot, sender] of senders.entries()) {
    const ids = slotLeads[slot]!;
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

export type LaunchInput = {
  steps: Array<{
    position: number;
    condition: StepCondition;
    branch: string;
    branchOn: BranchRule | null;
    variants: Array<{ subject: string; body: string }>;
  }>;
  senders: unknown[];
  leads: number;
  options: unknown;
};

/** What stops a launch, in plain words. Preflight shows the same list. */
export function launchProblems(campaign: LaunchInput): string[] {
  const options = readOptions(campaign.options);
  // A plain text email has no tracking, so a condition on it could never be true.
  const seen = (condition: StepCondition) =>
    condition === 'ALWAYS' ||
    (options.textOnly !== 'all' &&
      (condition.endsWith('OPENED') ? options.openTracking : options.linkTracking));
  const main = campaign.steps.filter((step) => branchOf(step) === 'A');
  const label = (position: number) => {
    const index = main.findIndex((step) => step.position === position);
    if (index >= 0) return `Step ${index + 1}`;
    const inB = campaign.steps.filter((step) => branchOf(step) === 'B');
    return `Branch B step ${inB.findIndex((step) => step.position === position) + 1}`;
  };
  const problems = [
    !campaign.leads && 'Add at least one lead.',
    !campaign.senders.length && 'Choose at least one email account.',
    !campaign.steps.length && 'Add at least one email step.',
    ...campaign.steps.flatMap((step) => [
      !step.variants.length && `${label(step.position)} has no active variant.`,
      step.position === 0 &&
        step.variants.some((variant) => !variant.subject.trim()) &&
        'Step 1 needs a subject.',
      step.variants.some((variant) => !htmlToText(variant.body)) &&
        `${label(step.position)} has an empty message.`,
      !seen(step.condition) &&
        `${label(step.position)} has a condition that needs open or link tracking.`,
      ...[
        ...new Set(
          step.variants.flatMap((variant) => [
            ...templateProblems(variant.subject),
            ...templateProblems(variant.body),
          ]),
        ),
      ].map((problem) => `${label(step.position)}: ${problem}`),
    ]),
    ...branchProblems(campaign.steps, {
      stopOnReply: options.stopOnReply,
      openTracking: options.textOnly !== 'all' && options.openTracking,
      linkTracking: options.textOnly !== 'all' && options.linkTracking,
    }),
  ].filter((value): value is string => Boolean(value));
  return problems;
}

export function assertLaunchable(campaign: LaunchInput): void {
  const problems = launchProblems(campaign);
  if (problems.length) throw new HttpError(422, problems.join(' '), 'NOT_READY');
}

/** Starts a draft, or continues a paused or completed campaign. */
export async function activateCampaign(campaignId: string, now = new Date()): Promise<void> {
  const facts = await factsFor(campaignId);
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
      await schedulePendingLeads(tx, campaignId, now, facts);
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
  const facts = await factsFor(campaignId);
  const ids = await prisma.$transaction(
    async (tx) => {
      // Two parallel imports must not both plan the same pending leads.
      await tx.$executeRaw`SELECT 1 FROM "Campaign" WHERE "id" = ${campaignId} FOR UPDATE`;
      return schedulePendingLeads(tx, campaignId, now, facts);
    },
    { timeout: LAUNCH_TX_MS, maxWait: 10_000 },
  );
  if (ids.length) await publishScheduled(campaignId, ids);
  // Every new lead can be at a domain without email, and then nothing else ends the campaign.
  else await completeIfDone(campaignId);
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
  const campaign = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
  const config = readOptions(campaign.options);
  const { timezone } = readSchedule(campaign.schedule);
  const signature = await signatureText(prisma, campaign.userId, config);
  const variants = await prisma.stepVariant.findMany({
    where: { step: { campaignId }, enabled: true },
    include: { step: true },
    orderBy: { position: 'asc' },
  });
  const emails = await prisma.email.findMany({
    where: { campaignId, status: 'SCHEDULED', campaignLeadId: { not: null } },
    include: { campaignLead: { include: { lead: true } }, sender: true },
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
    const position = email.stepPosition ?? 0;
    const seed = seedOf(email.campaignLead.id, position);
    const subject = renderSubject(variant.subject, email.campaignLead.lead, seed);
    // Only a follow-up in the same thread quotes; one with its own subject starts fresh.
    const quote =
      config.quotePrevious && email.inReplyTo
        ? await quotedEmail(prisma, email.campaignLead.id, position)
        : null;
    await prisma.email.updateMany({
      where: { id: email.id, status: 'SCHEDULED' },
      data: {
        variantId: variant.id,
        // An empty follow-up subject keeps the "Re:" subject made at scheduling time.
        ...(subject ? { subject } : {}),
        body: composeBody({
          template: variant.body,
          lead: email.campaignLead.lead,
          seed,
          sender: email.sender,
          signature,
          quote,
          timezone,
        }),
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
    // The caller marks the email SENT once, so the count goes up once per email.
    data: { stepsSent: { increment: 1 }, lastContactedAt: sentAt },
    include: nextStepInclude,
  });
  const sent = row.campaign.steps.find((step) => step.position === position);
  if (sent && branchOf(sent) === 'B' && row.branch !== 'B') {
    await tx.campaignLead.update({ where: { id: row.id }, data: { branch: 'B' } });
  }
  await createNextStep(tx, row, position, { subject: email.subject, messageId }, sentAt);
}

const nextStepInclude = {
  lead: true,
  sender: true,
  campaign: { include: stepsInclude },
} satisfies Prisma.CampaignLeadInclude;

type NextStepRow = Prisma.CampaignLeadGetPayload<{ include: typeof nextStepInclude }>;
type CampaignStep = NextStepRow['campaign']['steps'][number];

/** Stores the email after `position` on the lead's path, or ends the sequence when there is none. */
async function createNextStep(
  tx: Prisma.TransactionClient,
  row: NextStepRow,
  position: number,
  previous: { subject: string; messageId: string | null },
  from: Date,
): Promise<void> {
  await createStepEmail(tx, row, nextStepOf(row.campaign.steps, position), previous, from);
}

/** Stores the email of `step`, due `waitDays` after `from`, or ends the sequence without a step. */
async function createStepEmail(
  tx: Prisma.TransactionClient,
  row: NextStepRow,
  step: CampaignStep | undefined,
  previous: { subject: string; messageId: string | null },
  from: Date,
): Promise<void> {
  const options = readOptions(row.campaign.options);
  if (row.status !== 'ACTIVE' && !(row.status === 'REPLIED' && !options.stopOnReply)) return;

  const waited = from.getTime() + (step?.waitDays ?? 0) * DAY_MS;
  // An out-of-office reply holds the next step until the lead is back.
  const dueAt = new Date(Math.max(waited, row.resumeAt?.getTime() ?? 0));
  const at = step?.variants.length
    ? nextSendTime(leadSchedule(readSchedule(row.campaign.schedule), row.lead), dueAt)
    : null;
  if (!step || !at || !row.senderId || !row.sender) {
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
  const seed = seedOf(row.id, step.position);
  const subject = renderSubject(variant.subject, row.lead, seed);
  // Same subject line means same thread; a new subject starts a new one.
  const inReplyTo = subject ? null : previous.messageId;
  const quote =
    options.quotePrevious && inReplyTo ? await quotedEmail(tx, row.id, step.position) : null;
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
        subject: subject || `Re: ${previous.subject.replace(/^(re:\s*)+/i, '')}`,
        inReplyTo,
        body: composeBody({
          template: variant.body,
          lead: row.lead,
          seed,
          sender: row.sender,
          signature: await signatureText(tx, row.campaign.userId, options),
          quote,
          timezone: readSchedule(row.campaign.schedule).timezone,
        }),
        scheduledAt: at,
        idempotencyKey: stepKey(row.id, step.position),
      },
    ],
  });
}

/**
 * Leaves out a follow-up whose condition is not met, and plans the one after it.
 * Both happen in one transaction, so a crash cannot end the sequence early.
 */
export async function skipStep(
  email: Pick<Email, 'id' | 'campaignLeadId' | 'stepPosition'>,
  reason: string,
  now = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const cancelled = await tx.email.updateMany({
      where: { id: email.id, status: 'SCHEDULED' },
      data: { status: 'CANCELLED', errorMessage: reason },
    });
    if (!cancelled.count || !email.campaignLeadId || email.stepPosition === null) return false;
    const row = await tx.campaignLead.findUniqueOrThrow({
      where: { id: email.campaignLeadId },
      include: nextStepInclude,
    });
    // The next email continues the last conversation that the lead really got.
    const last = await tx.email.findFirst({
      where: { campaignLeadId: row.id, status: 'SENT' },
      orderBy: { stepPosition: 'desc' },
    });
    const previous = { subject: last?.subject ?? '', messageId: last?.providerMessageId ?? null };
    await createNextStep(tx, row, email.stepPosition, previous, now);
    return true;
  });
}

/**
 * A lead met the branch rule before this main-path email went out: the email
 * is left out and the first step of branch B is planned instead, waiting its
 * days from the lead's last email. One transaction, like skipStep.
 */
export async function switchBranch(
  email: Pick<Email, 'id' | 'campaignLeadId' | 'stepPosition'>,
  reason: string,
  now = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const cancelled = await tx.email.updateMany({
      where: { id: email.id, status: 'SCHEDULED' },
      data: { status: 'CANCELLED', errorMessage: reason },
    });
    if (!cancelled.count || !email.campaignLeadId) return false;
    const row = await tx.campaignLead.update({
      where: { id: email.campaignLeadId },
      data: { branch: 'B' },
      include: nextStepInclude,
    });
    const last = await tx.email.findFirst({
      where: { campaignLeadId: row.id, status: 'SENT' },
      orderBy: { stepPosition: 'desc' },
    });
    const previous = { subject: last?.subject ?? '', messageId: last?.providerMessageId ?? null };
    const from = row.lastContactedAt ?? now;
    await createStepEmail(tx, row, firstBranchStep(row.campaign.steps), previous, from);
    return true;
  });
}

/** Queues the follow-up that advanceSequence stored, after its transaction commits. */
export async function publishNextStep(
  email: Pick<Email, 'campaignLeadId' | 'stepPosition'>,
): Promise<void> {
  if (!email.campaignLeadId || email.stepPosition === null) return;
  // On a branch the next position is not always one more.
  const next = await prisma.email.findFirst({
    where: {
      campaignLeadId: email.campaignLeadId,
      stepPosition: { gt: email.stepPosition },
      status: 'SCHEDULED',
    },
    orderBy: { stepPosition: 'asc' },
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
  await tx.campaignLead.updateMany({
    where: { id: { in: ids } },
    data: { status, stopReason: message },
  });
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
