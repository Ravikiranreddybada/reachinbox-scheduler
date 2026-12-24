import { readOptions, readSchedule } from '../domain/campaignConfig.js';
import { nextSendTime } from '../domain/sendWindow.js';
import { prisma } from '../lib/infra.js';
import { checkLeads, type SkippedLead, type SkipReason } from './leadChecks.js';
import { domainOf } from './mailDomains.js';
import { DAY_MS, factsFor, launchProblems, planFirstSends, stepsInclude } from './sequence.js';

const LISTED_SKIPS = 100;

export interface Preflight {
  /** Launch refuses while any of these is true. */
  problems: string[];
  /** Launch goes ahead, but these deserve a look. */
  warnings: string[];
  /** Leads that wait for the first email. */
  waiting: number;
  eligible: number;
  skippedTotal: number;
  skippedByReason: Partial<Record<SkipReason, number>>;
  /** The first LISTED_SKIPS skipped leads. */
  skipped: Array<Pick<SkippedLead, 'campaignLeadId' | 'email' | 'reason' | 'message'>>;
  mailboxes: Array<{ id: string; email: string; problems: string[] }>;
  firstSendAt: string | null;
  lastFirstSendAt: string | null;
  /** When the last step of the last lead goes out if every lead gets every step. */
  estimatedFinishAt: string | null;
}

/**
 * What launch will do, without doing it: the same lead checks
 * (`checkLeads`), the same launch rules (`launchProblems`) and the same
 * planner (`planFirstSends`) that launch runs.
 */
export async function preflight(campaignId: string, now = new Date()): Promise<Preflight> {
  const facts = await factsFor(campaignId);
  const campaign = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaignId },
    include: {
      ...stepsInclude,
      senders: { include: { sender: true } },
      _count: { select: { leads: true } },
    },
  });
  const problems = launchProblems({ ...campaign, leads: campaign._count.leads });
  const warnings: string[] = [];
  const waitingLeads = await prisma.campaignLead.findMany({
    where: { campaignId, status: 'PENDING' },
    include: { lead: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const skipped = await checkLeads(prisma, campaign, waitingLeads, facts);
  const eligible = waitingLeads.filter((row) => !skipped.has(row.id));

  const senders = campaign.senders.map((row) => row.sender);
  const active = senders.filter((sender) => sender.active);
  const mailboxes = senders
    .map((sender) => ({
      id: sender.id,
      email: sender.email,
      problems: [
        ...(sender.active ? [] : ['Paused: it sends nothing until you resume it.']),
        ...(sender.imapError ? [`Replies are not being read: ${sender.imapError}`] : []),
      ],
    }))
    .filter((row) => row.problems.length);
  if (waitingLeads.length && senders.length && !active.length) {
    problems.push('Every selected email account is paused.');
  }
  if (waitingLeads.length && !eligible.length) {
    warnings.push('Every waiting lead would be skipped, so nothing would be sent.');
  }

  const schedule = readSchedule(campaign.schedule);
  const options = readOptions(campaign.options);
  let firstSendAt: Date | null = null;
  let lastFirstSendAt: Date | null = null;
  let estimatedFinishAt: Date | null = null;
  if (active.length && eligible.length && campaign.steps[0]?.variants.length) {
    const waiting = await prisma.email.findMany({
      where: { campaignId, status: 'SCHEDULED', stepPosition: 0 },
      select: { senderId: true, scheduledAt: true },
    });
    const plan = planFirstSends({
      senders: active,
      leads: eligible.map((row) => ({ id: row.id, email: row.lead.email })),
      schedule,
      options,
      waiting,
      now,
      providerFor: (email) => facts.get(domainOf(email))?.provider,
    });
    if (!plan.ok) {
      problems.push(
        'The schedule ends before every lead gets the first email. Move the end date or raise the daily limit.',
      );
    } else if (plan.sends.length) {
      const times = plan.sends.map((send) => send.at.getTime());
      firstSendAt = new Date(Math.min(...times));
      lastFirstSendAt = new Date(Math.max(...times));
      let finish: Date | null = lastFirstSendAt;
      for (const step of campaign.steps.slice(1)) {
        if (!finish || !step.variants.length) break;
        finish = nextSendTime(schedule, new Date(finish.getTime() + step.waitDays * DAY_MS));
      }
      estimatedFinishAt = finish;
      if (!finish) warnings.push('The schedule ends before the last follow-ups can go out.');
    }
  }

  const skippedByReason: Partial<Record<SkipReason, number>> = {};
  for (const row of skipped.values()) {
    skippedByReason[row.reason] = (skippedByReason[row.reason] ?? 0) + 1;
  }
  return {
    problems,
    warnings,
    waiting: waitingLeads.length,
    eligible: eligible.length,
    skippedTotal: skipped.size,
    skippedByReason,
    skipped: [...skipped.values()]
      .slice(0, LISTED_SKIPS)
      .map(({ campaignLeadId, email, reason, message }) => ({
        campaignLeadId,
        email,
        reason,
        message,
      })),
    mailboxes,
    firstSendAt: firstSendAt?.toISOString() ?? null,
    lastFirstSendAt: lastFirstSendAt?.toISOString() ?? null,
    estimatedFinishAt: estimatedFinishAt?.toISOString() ?? null,
  };
}
