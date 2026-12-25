import { htmlToText } from '../lib/html.js';

/** Mail providers that host many people: their home page says nothing about a lead. */
export const SHARED_MAIL_DOMAINS = new Set([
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

const MAX_TEXT = 6_000;
const SUMMARY_CHARS = 400;

export interface PageFacts {
  title: string;
  description: string;
  /** Visible words of the page, without scripts, menus and footers. */
  text: string;
}

const decodeEntities = (value: string) =>
  value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function meta(html: string, names: string[]): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const content = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (name && content && names.includes(name)) return decodeEntities(content);
  }
  return '';
}

/** Reads the title, the description and the visible text of an HTML page. */
export function pageFacts(html: string): PageFacts {
  const title =
    decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') ||
    meta(html, ['og:title']);
  const description = meta(html, ['description', 'og:description', 'twitter:description']);
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<head\b[\s\S]*?<\/head>/i, ' ');
  const text = htmlToText(body).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return { title: title.slice(0, 300), description: description.slice(0, 1_000), text };
}

/** The summary without AI: the page's own description, or its first words. */
export function plainSummary(facts: PageFacts): string {
  if (facts.description) return facts.description.slice(0, SUMMARY_CHARS);
  const words = facts.text.slice(0, SUMMARY_CHARS);
  return facts.text.length > SUMMARY_CHARS ? `${words.replace(/\s+\S*$/, '')}…` : words;
}

/**
 * The address to read for a lead: its website column, or else the domain of a
 * work email address. Null when there is nothing to read.
 */
export function websiteOf(lead: { website: string; email: string }): string | null {
  const given = lead.website.trim();
  if (given) {
    try {
      const url = new URL(/^https?:\/\//i.test(given) ? given : `https://${given}`);
      return url.hostname.includes('.') ? url.toString() : null;
    } catch {
      return null;
    }
  }
  const domain = lead.email.split('@')[1]?.toLowerCase();
  if (!domain || SHARED_MAIL_DOMAINS.has(domain)) return null;
  return `https://${domain}/`;
}
