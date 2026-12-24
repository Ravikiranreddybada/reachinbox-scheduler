import { readOptions } from '../domain/campaignConfig.js';
import { htmlToText, sanitizeEmailHtml } from '../lib/html.js';
import { openPixel, trackingBase, trackLinks } from '../lib/tracking.js';
import { unsubscribeUrl } from '../lib/unsubscribe.js';
import type { DeliveryEmail } from './campaignGate.js';

export interface EmailContent {
  message: {
    html?: string;
    text: string;
    cc?: string[];
    bcc?: string[];
    inReplyTo?: string;
    references?: string;
  };
  headers: Record<string, string>;
}

/** Builds the final body, tracking, unsubscribe parts, and thread headers for one email. */
export function buildContent(email: DeliveryEmail, body: string): EmailContent {
  const safeBody = sanitizeEmailHtml(body);
  const { kind } = email.campaign;
  const thread = email.inReplyTo ? { inReplyTo: email.inReplyTo, references: email.inReplyTo } : {};
  // One-to-one replies, placement tests, test sends to yourself and account mail are not bulk mail.
  if (kind === 'REPLY' || kind === 'PLACEMENT' || kind === 'SYSTEM' || kind === 'TEST') {
    return { message: { html: safeBody, text: htmlToText(body), ...thread }, headers: {} };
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
      },
      headers,
    };
  }

  const options = readOptions(email.campaign.options);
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
      ...(options.cc.length ? { cc: options.cc } : {}),
      ...(options.bcc.length ? { bcc: options.bcc } : {}),
      ...thread,
    },
    headers,
  };
}
