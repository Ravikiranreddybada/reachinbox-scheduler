import type { Prisma } from '@prisma/client';
import type { CampaignOptions } from '../domain/campaignConfig.js';
import {
  type LeadFields,
  renderBody,
  renderSignature,
  type SenderFields,
} from '../domain/personalize.js';
import { escapeHtml, sanitizeEmailHtml } from '../lib/html.js';

/** The email a follow-up quotes: the last one this lead really got. */
export interface QuotedEmail {
  body: string;
  sentAt: Date;
  from: SenderFields;
}

export interface BodyParts {
  /** The variant's text, before variables. */
  template: string;
  lead: LeadFields;
  seed: string;
  sender: SenderFields;
  /** The chosen signature's text, before variables. Null adds none. */
  signature: string | null;
  /** Set only for a follow-up in the same thread, when the campaign quotes. */
  quote: QuotedEmail | null;
  timezone: string;
}

/** "On 23 Dec 2026, 10:04, Ana <ana@corp.example> wrote:", in the campaign's time zone. */
export function quoteLine(quote: QuotedEmail, timezone: string): string {
  const when = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(quote.sentAt);
  const name = quote.from.displayName?.trim();
  const who = name ? `${name} <${quote.from.email}>` : quote.from.email;
  return `On ${when}, ${who} wrote:`;
}

/**
 * The body a lead gets: the step's text, then the signature, then the quoted
 * earlier email. It is stored on the Email row, so what the email page shows
 * is what was sent (tracking and the unsubscribe link are added at send time).
 */
export function composeBody(parts: BodyParts): string {
  const main = renderBody(parts.template, parts.lead, parts.seed);
  const signature = parts.signature?.trim()
    ? `<br><div>${renderSignature(parts.signature, parts.lead, parts.sender)}</div>`
    : '';
  const quote = parts.quote
    ? `<br><div><p>${escapeHtml(quoteLine(parts.quote, parts.timezone))}</p>` +
      `<blockquote style="margin-left:8px;padding-left:8px">${parts.quote.body}</blockquote></div>`
    : '';
  return sanitizeEmailHtml(`${main}${signature}${quote}`);
}

/** The signature text a campaign uses, or null when it has none or it was deleted. */
export async function signatureText(
  db: Prisma.TransactionClient,
  userId: string,
  options: Pick<CampaignOptions, 'signatureId'>,
): Promise<string | null> {
  if (!options.signatureId) return null;
  const row = await db.signature.findFirst({
    where: { id: options.signatureId, userId },
    select: { body: true },
  });
  return row?.body ?? null;
}

/**
 * The email to quote under the follow-up at `position`: the latest sent email of
 * this lead before it. Legacy rows keep their body on the campaign.
 */
export async function quotedEmail(
  db: Prisma.TransactionClient,
  campaignLeadId: string,
  position: number,
): Promise<QuotedEmail | null> {
  const row = await db.email.findFirst({
    where: { campaignLeadId, status: 'SENT', stepPosition: { lt: position } },
    orderBy: { stepPosition: 'desc' },
    select: {
      body: true,
      sentAt: true,
      campaign: { select: { body: true } },
      sender: { select: { email: true, displayName: true } },
    },
  });
  if (!row?.sentAt) return null;
  return { body: row.body ?? row.campaign.body ?? '', sentAt: row.sentAt, from: row.sender };
}
