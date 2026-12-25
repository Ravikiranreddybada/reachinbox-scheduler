import type { CampaignLeadStatus, Prisma, StepCondition } from '@prisma/client';
import { branchOf, type BranchRule, RULE_TEXT, ruleBefore } from '../domain/branches.js';
import { readOptions, readSchedule } from '../domain/campaignConfig.js';
import { effectiveDailyLimit } from '../domain/ramp.js';
import {
  holidayAt,
  leadSchedule,
  localDay,
  nextSendTime,
  startOfNextDay,
  windowCloses,
} from '../domain/sendWindow.js';
import { prisma } from '../lib/infra.js';
import { takeCampaignSlot } from './campaignGap.js';
import { chargeDaily, type DailyCharge } from './dailyQuota.js';
import { domainOf } from './mailDomains.js';

export const deliveryInclude = {
  sender: true,
  campaign: true,
  // The zone of a lead comes from these two fields.
  campaignLead: { include: { lead: { select: { custom: true, location: true } } } },
} satisfies Prisma.EmailInclude;
export type DeliveryEmail = Prisma.EmailGetPayload<{ include: typeof deliveryInclude }>;

export type PolicyDecision =
  | { kind: 'send' }
  /** The job ends and the row stays SCHEDULED. Resume publishes it again. */
  | { kind: 'hold'; reason: string }
  /** The reason is shown on the email's timeline. */
  | { kind: 'defer'; at: Date; reason: string }
  /** Leaves out this email and plans the next step. */
  | { kind: 'advance'; reason: string }
  /** The lead met a branch rule: leaves out this email and plans the first step of branch B. */
  | { kind: 'branch'; reason: string }
  | { kind: 'skip'; reason: string; leadStatus?: CampaignLeadStatus };

const PAUSED_ACCOUNT_RECHECK_MS = 10 * 60_000;

/**
 * A reply from one gmail.com user says nothing about another gmail.com user,
 * and two gmail.com users are not one company.
 */
export const SHARED_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

/**
 * A running campaign that already has this lead, or null. Launch skips such a
 * lead, but two campaigns that launch at the same moment both pass that check.
 * The lead stays with the campaign that already sent to it, or else with the
 * older row, so exactly one of the two goes on.
 */
async function otherCampaign(email: DeliveryEmail): Promise<string | null> {
  const lead = email.campaignLead;
  if (!lead || email.stepPosition !== 0) return null;
  const other = await prisma.campaignLead.findFirst({
    where: {
      leadId: lead.leadId,
      id: { not: lead.id },
      status: 'ACTIVE',
      campaign: { status: 'ACTIVE', kind: 'SEQUENCE' },
      OR: [
        { stepsSent: { gt: 0 } },
        { createdAt: { lt: lead.createdAt } },
        { createdAt: lead.createdAt, id: { lt: lead.id } },
      ],
    },
    select: { campaign: { select: { name: true } } },
  });
  return other ? other.campaign.name || 'Untitled' : null;
}

const CONDITION_TEXT: Record<StepCondition, string> = {
  ALWAYS: '',
  OPENED: 'the lead opened no email',
  NOT_OPENED: 'the lead opened an email',
  CLICKED: 'the lead clicked no link',
  NOT_CLICKED: 'the lead clicked a link',
};

/** True when the lead did what the rule asks, in this campaign. */
async function ruleMet(email: DeliveryEmail, rule: BranchRule): Promise<boolean> {
  if (rule === 'REPLIED') return Boolean(email.campaignLead?.repliedAt);
  const field = rule === 'OPENED' ? 'openedAt' : 'clickedAt';
  const count = await prisma.email.count({
    where: { campaignLeadId: email.campaignLeadId, status: 'SENT', [field]: { not: null } },
  });
  return count > 0;
}

/**
 * Branches, checked before a follow-up goes to a lead who is still on the main
 * path. A met rule before a main-path email moves the lead to branch B. The
 * first B step after the last main step goes out only when its rule is met.
 */
async function branchDecision(email: DeliveryEmail): Promise<PolicyDecision | null> {
  const lead = email.campaignLead;
  if (!lead || !email.stepPosition) return null;
  const steps = await prisma.sequenceStep.findMany({
    where: { campaignId: email.campaignId },
    select: { position: true, branch: true, branchOn: true },
  });
  const step = steps.find((item) => item.position === email.stepPosition);
  if (!step || lead.branch === 'B') return null;
  const rule = ruleBefore(steps, step.position);
  if (branchOf(step) === 'B') {
    if (rule && (await ruleMet(email, rule))) return null;
    return {
      kind: 'skip',
      reason: `Skipped: branch B is for leads who ${rule ? RULE_TEXT[rule] : 'met its rule'}.`,
      leadStatus: 'COMPLETED',
    };
  }
  if (rule && (await ruleMet(email, rule))) {
    return { kind: 'branch', reason: `Moved to branch B: the lead ${RULE_TEXT[rule]}.` };
  }
  return null;
}

/** Why a conditional follow-up must not go out, or null when it may. */
async function unmetCondition(email: DeliveryEmail): Promise<string | null> {
  if (!email.campaignLeadId || !email.stepPosition) return null;
  const step = await prisma.sequenceStep.findUnique({
    where: {
      campaignId_position: { campaignId: email.campaignId, position: email.stepPosition },
    },
    select: { condition: true },
  });
  const condition = step?.condition ?? 'ALWAYS';
  if (condition === 'ALWAYS') return null;
  const field = condition.endsWith('OPENED') ? 'openedAt' : 'clickedAt';
  const happened = await prisma.email.count({
    where: { campaignLeadId: email.campaignLeadId, status: 'SENT', [field]: { not: null } },
  });
  const met = condition.startsWith('NOT_') ? happened === 0 : happened > 0;
  return met ? null : `Skipped: ${CONDITION_TEXT[condition]}.`;
}

/** True when the free places of today are all needed for first emails that still wait. */
async function newLeadsNeedToday(
  email: DeliveryEmail,
  day: string,
  dayEnds: Date,
  limits: { dailyLimit: number; maxNewLeadsPerDay: number | null },
): Promise<boolean> {
  const scope = `campaign:${email.campaignId}`;
  const [charged, used, waiting] = await Promise.all([
    prisma.dailySend.count({ where: { scope, day, emailId: email.id } }),
    prisma.dailySend.count({ where: { scope, day } }),
    prisma.$queryRaw<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM "Email" e
      WHERE e."campaignId" = ${email.campaignId} AND e."status" = 'SCHEDULED'
        AND e."stepPosition" = 0 AND e."scheduledAt" < ${dayEnds}
        AND NOT EXISTS (SELECT 1 FROM "DailySend" d WHERE d."emailId" = e."id")`,
  ]);
  if (charged) return false;
  const needed = Math.min(waiting[0]?.count ?? 0, limits.maxNewLeadsPerDay ?? Infinity);
  return needed > 0 && limits.dailyLimit - used <= needed;
}

/**
 * Campaign rules for one send. Runs before the hourly quota is reserved, on
 * every attempt, so a pause or a reply that arrives while a job waits is seen.
 */
export async function checkCampaignPolicy(
  email: DeliveryEmail,
  now = new Date(),
): Promise<PolicyDecision> {
  const { campaign, campaignLead } = email;
  if (campaign.status === 'PAUSED' || campaign.status === 'DRAFT') {
    return {
      kind: 'hold',
      reason:
        campaign.status === 'PAUSED'
          ? `Held: the campaign is paused${campaign.pausedReason ? ` (${campaign.pausedReason})` : ''}.`
          : 'Held: the campaign is a draft.',
    };
  }

  const domain = domainOf(email.recipient);
  const blocked = await prisma.blockedDomain.count({ where: { userId: email.userId, domain } });
  if (blocked) {
    return {
      kind: 'skip',
      reason: `Skipped: ${domain} is on the blocklist.`,
      leadStatus: 'STOPPED',
    };
  }
  if (!email.sender.active) {
    return {
      kind: 'defer',
      at: new Date(now.getTime() + PAUSED_ACCOUNT_RECHECK_MS),
      reason: email.sender.quarantinedAt
        ? `Waiting: SupMail paused the mailbox ${email.sender.email}. ${email.sender.quarantineReason ?? ''}`.trim()
        : `Waiting: the mailbox ${email.sender.email} is paused.`,
    };
  }
  if (campaign.kind !== 'SEQUENCE') return { kind: 'send' };

  const options = readOptions(campaign.options);
  const schedule = readSchedule(campaign.schedule);
  if (campaignLead) {
    const replied = campaignLead.status === 'REPLIED';
    if (replied ? options.stopOnReply : campaignLead.status !== 'ACTIVE') {
      return { kind: 'skip', reason: `Skipped: the lead is ${campaignLead.status.toLowerCase()}.` };
    }
  }
  if (options.stopOnDomainReply && !SHARED_DOMAINS.has(domain)) {
    const replies = await prisma.campaignLead.count({
      where: {
        campaignId: campaign.id,
        repliedAt: { not: null },
        lead: { email: { endsWith: `@${domain}` } },
      },
    });
    if (replies) {
      return {
        kind: 'skip',
        reason: `Skipped: someone at ${domain} already replied.`,
        leadStatus: 'STOPPED',
      };
    }
  }

  // Hours and holidays in the lead's zone when asked; daily limits keep the campaign's days.
  const hours = leadSchedule(schedule, campaignLead?.lead);
  const ended = {
    kind: 'skip',
    reason: 'Skipped: the campaign end date passed.',
    leadStatus: 'STOPPED',
  } as const;
  if (campaignLead?.resumeAt && campaignLead.resumeAt > now) {
    const back = nextSendTime(hours, campaignLead.resumeAt);
    if (!back) return ended;
    const day = campaignLead.resumeAt.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: hours.timezone,
    });
    return {
      kind: 'defer',
      at: back,
      reason: `Waiting: the lead's automatic reply says they are back on ${day}.`,
    };
  }
  const sendAt = nextSendTime(hours, now);
  if (!sendAt) return ended;
  if (sendAt > now) {
    const holiday = holidayAt(hours, now);
    const zone = hours === schedule ? '' : ` in the lead's time zone (${hours.timezone})`;
    return {
      kind: 'defer',
      at: sendAt,
      reason: holiday
        ? `Waiting: ${holiday} is a public holiday${zone}.`
        : `Waiting: outside the campaign's sending hours${zone}.`,
    };
  }
  const busy = await otherCampaign(email);
  if (busy) {
    return {
      kind: 'skip',
      reason: `Skipped: the lead is already in the running campaign "${busy}".`,
      leadStatus: 'STOPPED',
    };
  }
  const branched = await branchDecision(email);
  if (branched) return branched;
  const unmet = await unmetCondition(email);
  if (unmet) return { kind: 'advance', reason: unmet };

  const day = localDay(now, schedule.timezone);
  if (options.prioritizeNewLeads && email.stepPosition) {
    const dayEnds = startOfNextDay(now, schedule.timezone);
    // On the last day of the campaign there is no later place, so the follow-up competes as usual.
    const later = nextSendTime(hours, dayEnds);
    if (later && (await newLeadsNeedToday(email, day, dayEnds, options))) {
      return {
        kind: 'defer',
        at: later,
        reason: "Waiting: today's free places are kept for first emails.",
      };
    }
  }
  const senderLimit = effectiveDailyLimit(email.sender, now);
  const charges: DailyCharge[] = [
    { scope: `campaign:${campaign.id}`, day, limit: options.dailyLimit },
    ...(senderLimit
      ? // One fixed zone per account, because several campaigns share the account.
        [
          {
            scope: `sender:${email.senderId}`,
            day: localDay(now, 'UTC'),
            limit: senderLimit,
          },
        ]
      : []),
    ...(options.maxNewLeadsPerDay && email.stepPosition === 0
      ? [{ scope: `new:${campaign.id}`, day, limit: options.maxNewLeadsPerDay }]
      : []),
    // One count per company across every campaign of the workspace, on the UTC day.
    ...(options.companyDailyCap && !SHARED_DOMAINS.has(domain)
      ? [
          {
            scope: `company:${email.userId}:${domain}`,
            day: localDay(now, 'UTC'),
            limit: options.companyDailyCap,
          },
        ]
      : []),
  ];
  const full = await chargeDaily(email.id, charges);
  if (!full) {
    const slot = await takeCampaignSlot(
      email,
      schedule.gapMinutes * 60_000,
      windowCloses(hours, now).getTime(),
      now.getTime(),
    );
    if (!slot) return { kind: 'send' };
    const next = nextSendTime(hours, new Date(slot));
    if (next) {
      return {
        kind: 'defer',
        at: next,
        reason: `Waiting its turn: the campaign leaves ${schedule.gapMinutes} minutes between emails.`,
      };
    }
    return ended;
  }
  const utcDay = full.startsWith('sender:') || full.startsWith('company:');
  const tomorrow = startOfNextDay(now, utcDay ? 'UTC' : schedule.timezone);
  const at = nextSendTime(hours, tomorrow);
  const reached = full.startsWith('sender:')
    ? `the mailbox's daily limit of ${senderLimit}`
    : full.startsWith('company:')
      ? `the limit of ${options.companyDailyCap} ${options.companyDailyCap === 1 ? 'email' : 'emails'} a day to people at ${domain}`
      : full.startsWith('new:')
        ? `the campaign's limit of ${options.maxNewLeadsPerDay} new leads a day`
        : `the campaign's daily limit of ${options.dailyLimit}`;
  return at ? { kind: 'defer', at, reason: `Waiting: ${reached} is reached for today.` } : ended;
}
