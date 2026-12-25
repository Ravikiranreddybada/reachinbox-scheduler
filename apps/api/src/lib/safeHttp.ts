import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { env } from '../config/env.js';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 127],
  ['64:ff9b::', 96],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** True for loopback, private, link-local, and other non-public addresses. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return blocked.check(mapped, 'ipv4');
  const family = isIP(address);
  if (!family) return true;
  if (/^::ffff:/i.test(address)) return true;
  return blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * Checks the address that the socket will really use. A check before the
 * connection could be bypassed by DNS that changes its answer.
 */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    const first = addresses[0];
    if (
      !first ||
      (!env.ALLOW_PRIVATE_HOSTS && addresses.some((a) => isPrivateAddress(a.address)))
    ) {
      return callback(new Error('This host is not on the public internet.'), '', 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, first.address, first.family);
  });
};

/** Throws when a literal IP host is private. Host names are checked by guardedLookup. */
export function assertPublicHost(hostname: string): void {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (!env.ALLOW_PRIVATE_HOSTS && isIP(host) && isPrivateAddress(host)) {
    throw new Error('This host is not on the public internet.');
  }
}

/** Resolves a mail host once and returns a checked address to connect to. */
export function resolvePublicHost(host: string): Promise<string> {
  assertPublicHost(host);
  return new Promise((resolve, reject) => {
    guardedLookup(host, { all: false }, (error, address) =>
      error ? reject(error) : resolve(String(address)),
    );
  });
}

const TIMEOUT_MS = 10_000;

/** POSTs JSON to a user-supplied URL. Does not follow redirects and does not read the body. */
export function postJson(
  target: string,
  body: string,
  headers: Record<string, string>,
): Promise<number> {
  const url = new URL(target);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Use an http(s) URL.');
  assertPublicHost(url.hostname);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request(
      url,
      {
        method: 'POST',
        lookup: guardedLookup,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

const MAX_TEXT = 2_000;

/** GETs a short text from a user-supplied host, with the same address checks. */
export function getText(target: string): Promise<{ status: number; text: string }> {
  const url = new URL(target);
  assertPublicHost(url.hostname);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.get(
      url,
      { lookup: guardedLookup, signal: AbortSignal.timeout(TIMEOUT_MS) },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
          if (text.length > MAX_TEXT) response.destroy(new Error('The answer is too long.'));
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text }));
        response.on('error', reject);
      },
    );
    request.on('error', reject);
  });
}

const MAX_REDIRECTS = 3;

export interface FetchedPage {
  url: string;
  status: number;
  contentType: string;
  text: string;
}

/**
 * GETs a page or a file from a user-supplied URL. Follows at most three
 * redirects, and each new address gets the same public-host check. Stops
 * reading at FETCH_MAX_BYTES and refuses content types not asked for.
 */
export async function fetchPage(
  target: string,
  accept: RegExp = /^(text\/html|application\/xhtml\+xml|text\/plain)/i,
): Promise<FetchedPage> {
  let url = new URL(target);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new Error('Use an http(s) URL.');
    assertPublicHost(url.hostname);
    const page = await getOnce(url, accept);
    if ('location' in page) {
      url = new URL(page.location, url);
      continue;
    }
    return page;
  }
  throw new Error('The page redirects too many times.');
}

function getOnce(url: URL, accept: RegExp): Promise<FetchedPage | { location: string }> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.get(
      url,
      {
        lookup: guardedLookup,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'User-Agent': 'SupMail research', Accept: 'text/html,text/plain,text/csv' },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location) {
          response.resume();
          return resolve({ location: response.headers.location });
        }
        const contentType = String(response.headers['content-type'] ?? '');
        if (status < 400 && !accept.test(contentType)) {
          response.resume();
          return reject(
            new Error(`The address gave ${contentType || 'an unknown type'}, not a page.`),
          );
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let cut = false;
        response.on('data', (chunk: Buffer) => {
          if (cut) return;
          size += chunk.length;
          chunks.push(chunk);
          // Enough to read: a page is cut, not refused.
          if (size >= env.FETCH_MAX_BYTES) {
            cut = true;
            response.destroy();
            resolve({ url: url.toString(), status, contentType, text: decode(chunks) });
          }
        });
        response.on('end', () =>
          resolve({ url: url.toString(), status, contentType, text: decode(chunks) }),
        );
        response.on('error', (error) => (cut ? undefined : reject(error)));
      },
    );
    request.on('error', reject);
  });
}

const decode = (chunks: Buffer[]) =>
  Buffer.concat(chunks).subarray(0, env.FETCH_MAX_BYTES).toString('utf8');
