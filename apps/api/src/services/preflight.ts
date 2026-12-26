import { readOptions, readSchedule } from '../domain/campaignConfig.js';
import { placeholdersIn } from '../domain/draftCheck.js';
import { leadZone } from '../domain/leadZone.js';
import { nextSendTime } from '../domain/sendWindow.js';
import { htmlToText } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { checkLeads, type SkippedLead, type SkipReason } from './leadChecks.js';
import { domainOf } from './mailDomains.js';
import { hasOwnLogin, mayDeliverFrom, reachesNobody } from './senderRule.js';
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
  /**
   * Where the eligible leads get their mail. Null when the campaign's options
   * need no DNS facts, so none were read (DNS is slow for large lists).
   */
  hosts: {
    google: number;
    microsoft: number;
    other: number;
    /** Not read in time. Launch treats these as unknown and does not skip them. */
    unknown: number;
    gateways: Array<{ name: string; leads: number }>;
  } | null;
}

/** AI columns the emails use, with how many of these leads still wait for a review. */
async function unreviewedValues(userId: string, texts: string[], leadIds: string[]) {
  const columns = await prisma.aiColumn.findMany({ where: { userId } });
  const used = columns.filter(({ name }) => {
    const variable = new RegExp(`\\{\\{\\s*${name}\\s*(\\||\\}\\})`);
    return texts.some((text) => variable.test(text));
  });
  const counts = await Promise.all(
    used.map(async ({ id, name }) => ({
      name,
      leads: await prisma.leadAiValue.count({
        where: { columnId: id, leadId: { in: leadIds }, status: { in: ['DRAFT', 'PENDING'] } },
      }),
    })),
  );
  return counts.filter((row) => row.leads > 0);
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
  for (const sender of active) {
    if (reachesNobody(sender)) {
      warnings.push(
        hasOwnLogin(sender)
          ? `Test mode: emails from ${sender.email} reach nobody.`
          : `Test mode: ${sender.email} is not connected, so its emails reach nobody.`,
      );
    } else if (!(await mayDeliverFrom(campaign.userId, sender))) {
      problems.push(`${sender.email} is not connected. Connect it in Email Accounts.`);
    }
  }
  if (waitingLeads.length && senders.length && !active.length) {
    problems.push('Every selected email account is paused.');
  }
  if (waitingLeads.length && !eligible.length) {
    warnings.push('Every waiting lead would be skipped, so nothing would be sent.');
  }

  const placeholders = placeholdersIn(
    campaign.steps
      .flatMap((step) => step.variants.map((item) => `${item.subject}\n${htmlToText(item.body)}`))
      .join('\n'),
  );
  if (placeholders.length) {
    warnings.push(
      `Your emails still have text in square brackets: ${placeholders.slice(0, 5).join(', ')}. Leads would see it as it is.`,
    );
  }

  const unreviewed = await unreviewedValues(
    campaign.userId,
    campaign.steps.flatMap((step) => step.variants.map((item) => `${item.subject}\n${item.body}`)),
    eligible.map((row) => row.leadId),
  );
  for (const { name, leads } of unreviewed) {
    warnings.push(
      `${leads === 1 ? '1 lead has' : `${leads} leads have`} a {{${name}}} from AI that you did not approve. Approve it in AI Columns, or the email goes out without it.`,
    );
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
      leads: eligible.map((row) => ({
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
      if (schedule.leadTimezone) {
        const unknown = eligible.filter((row) => !leadZone(row.lead)).length;
        if (unknown) {
          warnings.push(
            `${unknown} ${unknown === 1 ? 'lead has' : 'leads have'} no time zone column and no location SupMail knows, so ${unknown === 1 ? 'it gets' : 'they get'} the campaign's zone (${schedule.timezone}).`,
          );
        }
      }
      if (!finish) warnings.push('The schedule ends before the last follow-ups can go out.');
    }
  }

  let hosts: Preflight['hosts'] = null;
  if (facts.size) {
    hosts = { google: 0, microsoft: 0, other: 0, unknown: 0, gateways: [] };
    const gateways = new Map<string, number>();
    for (const row of eligible) {
      const fact = facts.get(domainOf(row.lead.email));
      if (!fact) hosts.unknown += 1;
      else if (fact.provider === 'google' || fact.provider === 'microsoft')
        hosts[fact.provider] += 1;
      else hosts.other += 1;
      if (fact?.gateway) gateways.set(fact.gateway, (gateways.get(fact.gateway) ?? 0) + 1);
    }
    hosts.gateways = [...gateways]
      .map(([name, leads]) => ({ name, leads }))
      .sort((a, b) => b.leads - a.leads);
    if (hosts.gateways.length && !options.skipProviders.includes('gateway')) {
      const behind = hosts.gateways.reduce((sum, row) => sum + row.leads, 0);
      warnings.push(
        `${behind} ${behind === 1 ? 'lead is' : 'leads are'} behind a security gateway (${hosts.gateways.map((row) => row.name).join(', ')}), which filters cold email harder.`,
      );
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
    hosts,
  };
}
