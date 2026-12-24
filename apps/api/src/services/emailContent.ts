import { readOptions } from '../domain/campaignConfig.js';
import { htmlToText, sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { openPixel, trackingBase, trackLinks } from '../lib/tracking.js';
import { unsubscribeUrl } from '../lib/unsubscribe.js';
import type { DeliveryEmail } from './campaignGate.js';

export interface EmailContent {
  message: {
    html?: string;
    text: string;
    cc?: string[];
    bcc?: string[];
    replyTo?: string;
    inReplyTo?: string;
    references?: string;
  };
  headers: Record<string, string>;
}

/** Extra copies of one sequence step. */
export interface StepCopies {
  cc: string[];
  bcc: string[];
}

const NO_COPIES: StepCopies = { cc: [], bcc: [] };

/** The CC and BCC set on the step this email belongs to. */
export async function stepCopies(email: DeliveryEmail): Promise<StepCopies> {
  if (email.campaign.kind !== 'SEQUENCE' || email.stepPosition === null) return NO_COPIES;
  const step = await prisma.sequenceStep.findUnique({
    where: {
      campaignId_position: { campaignId: email.campaignId, position: email.stepPosition },
    },
    select: { cc: true, bcc: true },
  });
  return step ?? NO_COPIES;
}

const merged = (...lists: string[][]) => [...new Set(lists.flat())];

/** Builds the final body, tracking, unsubscribe parts, and thread headers for one email. */
export function buildContent(
  email: DeliveryEmail,
  body: string,
  copies: StepCopies = NO_COPIES,
): EmailContent {
  const safeBody = sanitizeEmailHtml(body);
  const { kind } = email.campaign;
  const thread = email.inReplyTo ? { inReplyTo: email.inReplyTo, references: email.inReplyTo } : {};
  // The mailbox's reply-to applies to mail sent to people, not to tests, placement checks or account mail.
  const replyTo =
    email.sender.replyTo && (kind === 'SEQUENCE' || kind === 'QUICK' || kind === 'REPLY')
      ? { replyTo: email.sender.replyTo }
      : {};
  // One-to-one replies, placement tests, test sends to yourself and account mail are not bulk mail.
  if (kind === 'REPLY' || kind === 'PLACEMENT' || kind === 'SYSTEM' || kind === 'TEST') {
    return {
      message: { html: safeBody, text: htmlToText(body), ...thread, ...replyTo },
      headers: {},
    };
  }

  const unsubscribe = unsubscribeUrl(email.id);
  const headers = {
    'List-Unsubscribe': `<${unsubscribe}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
  const footer = `<p style="font-size:12px;color:#6b7280"><a href="${unsubscribe}">Unsubscribe</a></p>`;
  const textFooter = `\n\nUnsubscribe: ${unsubscribe}`;
  if (kind === 'QUICK') {
    return {
      message: {
        html: `${safeBody}${footer}`,
        text: `${htmlToText(body)}${textFooter}`,
        ...thread,
        ...replyTo,
      },
      headers,
    };
  }

  const options = readOptions(email.campaign.options);
  const cc = merged(options.cc, copies.cc);
  const bcc = merged(options.bcc, copies.bcc);
  const text = `${htmlToText(body)}${options.unsubscribeLink ? textFooter : ''}`;
  const plain =
    options.textOnly === 'all' || (options.textOnly === 'first' && email.stepPosition === 0);
  const base = trackingBase(email.sender.trackingDomain);
  const html = [
    options.linkTracking ? trackLinks(safeBody, email.id, base) : safeBody,
    options.unsubscribeLink ? footer : '',
    options.openTracking ? openPixel(email.id, base) : '',
  ].join('');
  return {
    message: {
      ...(plain ? {} : { html }),
      text,
      ...(cc.length ? { cc } : {}),
      ...(bcc.length ? { bcc } : {}),
      ...thread,
      ...replyTo,
    },
    headers,
  };
}
