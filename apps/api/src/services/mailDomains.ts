import type { MailDomain } from '@prisma/client';
import { Resolver } from 'node:dns/promises';
import {
  type DnsResult,
  gatewayOf,
  judgeAddress,
  providerOf,
  readDkim,
  readDmarc,
  readSpf,
} from '../domain/mailDns.js';
import { prisma } from '../lib/infra.js';

const FRESH_MS = 30 * 86_400_000;
const PARALLEL = 40;
/** A launch or a check must answer in time, so slow domains stay unknown. */
const BUDGET_MS = 20_000;
const resolver = new Resolver({ timeout: 3_000, tries: 2 });

export const domainOf = (address: string) => address.split('@')[1]?.toLowerCase() ?? '';

/** An empty answer is a fact. A timeout or a server failure is not, so it is thrown. */
async function records<T>(query: Promise<T[]>): Promise<T[]> {
  try {
    return await query;
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    if (['ENOTFOUND', 'ENODATA', 'EBADNAME'].includes(code)) return [];
    throw error;
  }
}

async function readDomain(domain: string): Promise<Omit<MailDomain, 'checkedAt'>> {
  const mx = await records(resolver.resolveMx(domain));
  if (mx.length) {
    const hosts = mx.map((row) => row.exchange);
    return { domain, provider: providerOf(hosts), gateway: gatewayOf(hosts), hasMx: true };
  }
  // RFC 5321: without MX records, mail goes to the address record.
  const hosts = await records<string>(resolver.resolve4(domain));
  const reachable = hosts.length || (await records<string>(resolver.resolve6(domain))).length;
  return { domain, provider: reachable ? 'other' : 'none', gateway: null, hasMx: false };
}

/** DNS facts by domain. A domain that could not be read in time is missing from the map. */
export async function domainFacts(addresses: string[]): Promise<Map<string, MailDomain>> {
  const domains = [...new Set(addresses.map(domainOf))].filter(Boolean);
  const stored = await prisma.mailDomain.findMany({
    where: { domain: { in: domains }, checkedAt: { gt: new Date(Date.now() - FRESH_MS) } },
  });
  const facts = new Map(stored.map((row) => [row.domain, row]));
  const queue = domains.filter((domain) => !facts.has(domain));
  const deadline = Date.now() + BUDGET_MS;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      for (let domain = queue.shift(); domain; domain = queue.shift()) {
        if (Date.now() > deadline) return;
        const fact = await readDomain(domain).catch(() => null);
        if (!fact) continue;
        const data = { ...fact, checkedAt: new Date() };
        facts.set(domain, data);
        await prisma.mailDomain.createMany({ data: [data], skipDuplicates: true });
        await prisma.mailDomain.updateMany({ where: { domain }, data });
      }
    }),
  );
  return facts;
}

export interface CheckSummary {
  ok: number;
  risky: number;
  invalid: number;
  /** The DNS server gave no answer. These leads keep their old result. */
  unknown: number;
}

/** Checks the domains of the given leads and stores the result on each lead. */
export async function checkLeads(userId: string, ids: string[]): Promise<CheckSummary> {
  const leads = await prisma.lead.findMany({
    where: { userId, id: { in: ids } },
    select: { id: true, email: true },
  });
  const facts = await domainFacts(leads.map((lead) => lead.email));
  const summary: CheckSummary = { ok: 0, risky: 0, invalid: 0, unknown: 0 };
  const groups = new Map<
    string,
    { check: 'OK' | 'RISKY' | 'INVALID'; note: string; ids: string[] }
  >();
  for (const lead of leads) {
    const fact = facts.get(domainOf(lead.email));
    if (!fact) {
      summary.unknown += 1;
      continue;
    }
    const result = judgeAddress(lead.email, fact);
    summary[result.check.toLowerCase() as 'ok' | 'risky' | 'invalid'] += 1;
    const group = groups.get(result.note) ?? { ...result, ids: [] };
    group.ids.push(lead.id);
    groups.set(result.note, group);
  }
  for (const { check, note, ids: group } of groups.values()) {
    await prisma.lead.updateMany({
      where: { id: { in: group } },
      data: { emailCheck: check, emailCheckNote: note, emailCheckedAt: new Date() },
    });
  }
  return summary;
}

/** Selectors that common mail providers use. */
const SELECTORS = [
  'google', 'selector1', 'selector2', 'default', 'dkim', 'mail', 'k1', 'k2', 's1', 's2',
  'zoho', 'zmail', 'protonmail', 'fm1', 'mxvault', 'smtp', 'pm', 'mandrill',
]; // prettier-ignore

const text = async (name: string) =>
  (await records(resolver.resolveTxt(name))).map((parts) => parts.join(''));

export interface DomainHealth {
  domain: string;
  provider: string;
  spf: DnsResult;
  dkim: DnsResult;
  dmarc: DnsResult;
}

/** Reads the sending records of a domain live, so a fixed record shows at once. */
export async function domainHealth(domain: string, selector?: string): Promise<DomainHealth> {
  const labels = domain.split('.');
  const readPolicy = async () => {
    // A subdomain without its own policy uses the one of its parent.
    for (let i = 0; labels.length - i >= 2; i += 1) {
      const found = readDmarc(await text(`_dmarc.${labels.slice(i).join('.')}`));
      if (found.record || labels.length - i === 2) return found;
    }
    return readDmarc([]);
  };
  const readKey = async () => {
    const names = selector ? [selector] : SELECTORS;
    const found = await Promise.all(
      names.map(async (name) =>
        readDkim(await text(`${name}._domainkey.${domain}`).catch(() => []), name),
      ),
    );
    return found.find((row) => row.record) ?? readDkim([], selector ?? null);
  };
  const [fact, spf, dkim, dmarc] = await Promise.all([
    readDomain(domain),
    text(domain).then(readSpf),
    readKey(),
    readPolicy(),
  ]);
  return { domain, provider: fact.provider, spf, dkim, dmarc };
}
