import type { CampaignLeadStatus, MailDomain, Prisma } from '@prisma/client';
import { z } from 'zod';
import { readOptions } from '../domain/campaignConfig.js';
import { type LeadFields, missingVariables } from '../domain/personalize.js';
import { domainOf } from './mailDomains.js';
import { LEAD_STATUS, suppressionMessage } from './suppressions.js';

export type SkipReason =
  | 'invalid'
  | 'suppressed'
  | 'blocked_domain'
  | 'undeliverable'
  | 'provider'
  | 'duplicate'
  | 'missing_variable';

const HOST_NAME: Record<string, string> = { google: 'Google', microsoft: 'Microsoft' };

/** Why a lead's mail host is left out by `skipProviders`, or null when it is not. */
export function skippedHost(fact: MailDomain | undefined, skip: readonly string[]): string | null {
  if (!fact || !skip.length || fact.provider === 'none') return null;
  if (fact.gateway && skip.includes('gateway')) {
    return `Skipped: ${fact.domain} is filtered by ${fact.gateway}, which this campaign leaves out.`;
  }
  if (!skip.includes(fact.provider)) return null;
  const name = HOST_NAME[fact.provider];
  return name
    ? `Skipped: ${fact.domain} gets its mail through ${name}, which this campaign leaves out.`
    : `Skipped: ${fact.domain} uses a mail host other than Google and Microsoft, which this campaign leaves out.`;
}

export interface SkippedLead {
  campaignLeadId: string;
  leadId: string;
  email: string;
  reason: SkipReason;
  message: string;
  leadStatus: CampaignLeadStatus;
}

type Db = Pick<Prisma.TransactionClient, 'suppression' | 'blockedDomain' | 'campaignLead'>;

export interface CheckedCampaign {
  id: string;
  userId: string;
  options: unknown;
  steps: Array<{ position: number; variants: Array<{ subject: string; body: string }> }>;
}

export type WaitingLead = {
  id: string;
  leadId: string;
  lead: LeadFields & { emailCheck: string | null; emailCheckNote: string };
};

const isAddress = (value: string) => z.string().email().safeParse(value).success;

/**
 * Decides which waiting leads must not get the first email, and why. Launch
 * and preflight both call this, so what preflight shows is what launch does.
 * `facts` holds the DNS answers for `skipUndeliverable`, read before any
 * transaction because DNS is slow.
 */
export async function checkLeads(
  db: Db,
  campaign: CheckedCampaign,
  rows: WaitingLead[],
  facts: Map<string, MailDomain>,
): Promise<Map<string, SkippedLead>> {
  const skipped = new Map<string, SkippedLead>();
  if (!rows.length) return skipped;
  const options = readOptions(campaign.options);
  const emails = [...new Set(rows.map((row) => row.lead.email))];
  const domains = [...new Set(emails.map(domainOf))];
  const [suppressions, blocked, elsewhere] = await Promise.all([
    db.suppression.findMany({
      where: { userId: campaign.userId, email: { in: emails } },
      select: { email: true, reason: true },
    }),
    db.blockedDomain.findMany({
      where: { userId: campaign.userId, domain: { in: domains } },
      select: { domain: true },
    }),
    db.campaignLead.findMany({
      where: {
        leadId: { in: rows.map((row) => row.leadId) },
        campaignId: { not: campaign.id },
        status: 'ACTIVE',
        campaign: { status: 'ACTIVE', kind: 'SEQUENCE' },
      },
      select: { leadId: true, campaign: { select: { name: true } } },
    }),
  ]);
  const suppressed = new Map(suppressions.map((row) => [row.email, row.reason]));
  const blockedDomains = new Set(blocked.map((row) => row.domain));
  const busy = new Map(elsewhere.map((row) => [row.leadId, row.campaign.name]));
  const templates = campaign.steps.flatMap((step) =>
    step.variants.flatMap((variant) => [variant.subject, variant.body]),
  );

  for (const row of rows) {
    const { email } = row.lead;
    const skip = (
      reason: SkipReason,
      message: string,
      leadStatus: CampaignLeadStatus = 'STOPPED',
    ) =>
      skipped.set(row.id, {
        campaignLeadId: row.id,
        leadId: row.leadId,
        email,
        reason,
        message,
        leadStatus,
      });
    const domain = domainOf(email);
    const reason = suppressed.get(email);
    if (!isAddress(email)) skip('invalid', 'Skipped: this is not a valid email address.');
    else if (row.lead.emailCheck === 'INVALID') {
      skip(
        'invalid',
        `Skipped: the address failed the email check${row.lead.emailCheckNote ? ` (${row.lead.emailCheckNote})` : ''}.`,
      );
    } else if (reason) skip('suppressed', suppressionMessage(reason), LEAD_STATUS[reason]);
    else if (blockedDomains.has(domain)) {
      skip('blocked_domain', `Skipped: ${domain} is on the blocklist.`);
    } else if (options.skipUndeliverable && facts.get(domain)?.provider === 'none') {
      skip('undeliverable', `Skipped: ${domain} cannot receive email.`);
    } else if (skippedHost(facts.get(domain), options.skipProviders)) {
      skip('provider', skippedHost(facts.get(domain), options.skipProviders)!);
    } else if (busy.has(row.leadId)) {
      skip(
        'duplicate',
        `Skipped: the lead is already in the running campaign "${busy.get(row.leadId) || 'Untitled'}".`,
      );
    } else {
      const missing = [...new Set(templates.flatMap((text) => missingVariables(text, row.lead)))];
      if (missing.length) {
        skip(
          'missing_variable',
          `Skipped: no value for ${missing.map((name) => `{{${name}}}`).join(', ')} and no fallback.`,
        );
      }
    }
  }
  return skipped;
}
