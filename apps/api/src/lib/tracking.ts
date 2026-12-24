import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

const sign = (payload: string) =>
  createHmac('sha256', env.SESSION_SECRET)
    .update(`track:${payload}`)
    .digest('base64url')
    .slice(0, 32);

/** Signed, so a click link only redirects to a URL that this API put in an email. */
export function signToken(value: object): string {
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function readToken<T>(token: string): T | null {
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

/** The own host of an account, or the host of this API. */
export const trackingBase = (domain: string | null) =>
  domain ? `https://${domain}` : env.API_PUBLIC_URL;

export const openPixel = (emailId: string, base: string = env.API_PUBLIC_URL) =>
  `<img src="${base}/t/o/${signToken({ e: emailId })}" width="1" height="1" alt="" style="display:none">`;

const decodeAttribute = (value: string) => value.replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** Rewrites web links in sanitized HTML. mailto links stay as they are. */
export function trackLinks(
  html: string,
  emailId: string,
  base: string = env.API_PUBLIC_URL,
): string {
  return html.replace(/href="(https?:\/\/[^"]+)"/gi, (_match, url: string) => {
    const token = signToken({ e: emailId, u: decodeAttribute(url) });
    return `href="${base}/t/c/${token}"`;
  });
}
