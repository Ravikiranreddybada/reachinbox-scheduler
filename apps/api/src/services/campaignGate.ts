import type { CampaignLeadStatus, Prisma } from '@prisma/client';
import { readOptions, readSchedule } from '../domain/campaignConfig.js';
import { localDay, nextSendTime, startOfNextDay, windowCloses } from '../domain/sendWindow.js';
import { prisma } from '../lib/infra.js';
import { takeCampaignSlot } from './campaignGap.js';
import { chargeDaily, type DailyCharge } from './dailyQuota.js';

export const deliveryInclude = {
  sender: true,
  campaign: true,
  campaignLead: true,
} satisfies Prisma.EmailInclude;
export type DeliveryEmail = Prisma.EmailGetPayload<{ include: typeof deliveryInclude }>;

export type PolicyDecision =
  | { kind: 'send' }
  /** The job ends and the row stays SCHEDULED. Resume publishes it again. */
  | { kind: 'hold' }
  | { kind: 'defer'; at: Date }
  | { kind: 'skip'; reason: string; leadStatus?: CampaignLeadStatus };

const PAUSED_ACCOUNT_RECHECK_MS = 10 * 60_000;

const domainOf = (address: string) => address.split('@')[1]?.toLowerCase() ?? '';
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

/**
 * Campaign rules for one send. Runs before the hourly quota is reserved, on
 * every attempt, so a pause or a reply that arrives while a job waits is seen.
 */
export async function checkCampaignPolicy(
  email: DeliveryEmail,
  now = new Date(),
): Promise<PolicyDecision> {
  const { campaign, campaignLead } = email;
  if (campaign.status === 'PAUSED' || campaign.status === 'DRAFT') return { kind: 'hold' };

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
    return { kind: 'defer', at: new Date(now.getTime() + PAUSED_ACCOUNT_RECHECK_MS) };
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
  if (sendAt > now) return { kind: 'defer', at: sendAt };

  const day = localDay(now, schedule.timezone);
  const charges: DailyCharge[] = [
    { scope: `campaign:${campaign.id}`, day, limit: options.dailyLimit },
    ...(email.sender.dailyLimit
      ? // One fixed zone per account, because several campaigns share the account.
        [
          {
            scope: `sender:${email.senderId}`,
            day: localDay(now, 'UTC'),
            limit: email.sender.dailyLimit,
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
    if (next) return { kind: 'defer', at: next };
    return {
      kind: 'skip',
      reason: 'Skipped: the campaign end date passed.',
      leadStatus: 'STOPPED',
    };
  }
  const tomorrow = startOfNextDay(now, full.startsWith('sender:') ? 'UTC' : schedule.timezone);
  const at = nextSendTime(schedule, tomorrow);
  return at
    ? { kind: 'defer', at }
    : { kind: 'skip', reason: 'Skipped: the campaign end date passed.', leadStatus: 'STOPPED' };
}
