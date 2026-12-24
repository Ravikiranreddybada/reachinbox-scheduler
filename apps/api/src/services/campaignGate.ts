import type { CampaignLeadStatus, Prisma, StepCondition } from '@prisma/client';
import { readOptions, readSchedule } from '../domain/campaignConfig.js';
import { effectiveDailyLimit } from '../domain/ramp.js';
import { localDay, nextSendTime, startOfNextDay, windowCloses } from '../domain/sendWindow.js';
import { prisma } from '../lib/infra.js';
import { takeCampaignSlot } from './campaignGap.js';
import { chargeDaily, type DailyCharge } from './dailyQuota.js';
import { domainOf } from './mailDomains.js';

export const deliveryInclude = {
  sender: true,
  campaign: true,
  campaignLead: true,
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
  | { kind: 'skip'; reason: string; leadStatus?: CampaignLeadStatus };

const PAUSED_ACCOUNT_RECHECK_MS = 10 * 60_000;

/** A reply from one gmail.com user says nothing about another gmail.com user. */
const SHARED_DOMAINS = new Set([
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

const CONDITION_TEXT: Record<StepCondition, string> = {
  ALWAYS: '',
  OPENED: 'the lead opened no email',
  NOT_OPENED: 'the lead opened an email',
  CLICKED: 'the lead clicked no link',
  NOT_CLICKED: 'the lead clicked a link',
};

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
      reason: `Waiting: the mailbox ${email.sender.email} is paused.`,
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

  const sendAt = nextSendTime(schedule, now);
  if (!sendAt) {
    return {
      kind: 'skip',
      reason: 'Skipped: the campaign end date passed.',
      leadStatus: 'STOPPED',
    };
  }
  if (sendAt > now) {
    return { kind: 'defer', at: sendAt, reason: "Waiting: outside the campaign's sending hours." };
  }
  const unmet = await unmetCondition(email);
  if (unmet) return { kind: 'advance', reason: unmet };

  const day = localDay(now, schedule.timezone);
  if (options.prioritizeNewLeads && email.stepPosition) {
    const dayEnds = startOfNextDay(now, schedule.timezone);
    // On the last day of the campaign there is no later place, so the follow-up competes as usual.
    const later = nextSendTime(schedule, dayEnds);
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
  ];
  const full = await chargeDaily(email.id, charges);
  if (!full) {
    const slot = await takeCampaignSlot(
      email,
      schedule.gapMinutes * 60_000,
      windowCloses(schedule, now).getTime(),
      now.getTime(),
    );
    if (!slot) return { kind: 'send' };
    const next = nextSendTime(schedule, new Date(slot));
    if (next) {
      return {
        kind: 'defer',
        at: next,
        reason: `Waiting its turn: the campaign leaves ${schedule.gapMinutes} minutes between emails.`,
      };
    }
    return {
      kind: 'skip',
      reason: 'Skipped: the campaign end date passed.',
      leadStatus: 'STOPPED',
    };
  }
  const tomorrow = startOfNextDay(now, full.startsWith('sender:') ? 'UTC' : schedule.timezone);
  const at = nextSendTime(schedule, tomorrow);
  const reached = full.startsWith('sender:')
    ? `the mailbox's daily limit of ${senderLimit}`
    : full.startsWith('new:')
      ? `the campaign's limit of ${options.maxNewLeadsPerDay} new leads a day`
      : `the campaign's daily limit of ${options.dailyLimit}`;
  return at
    ? { kind: 'defer', at, reason: `Waiting: ${reached} is reached for today.` }
    : { kind: 'skip', reason: 'Skipped: the campaign end date passed.', leadStatus: 'STOPPED' };
}
