export type MailProvider = 'google' | 'microsoft' | 'other' | 'none';

/** The mailbox provider behind a list of MX hosts. */
export function providerOf(hosts: string[]): MailProvider {
  const names = hosts.map((host) => host.toLowerCase().replace(/\.$/, ''));
  // RFC 7505: a single "." means that the domain accepts no mail.
  if (!names.some(Boolean)) return 'none';
  if (names.some((host) => /(^|\.)(google|googlemail)\.com$/.test(host))) return 'google';
  if (names.some((host) => /\.(protection\.outlook|olc\.protection\.outlook)\.com$/.test(host))) {
    return 'microsoft';
  }
  return 'other';
}

/** Filtering services that sit in front of a mailbox, by the domain of their MX hosts. */
const GATEWAYS: Array<[RegExp, string]> = [
  [/(^|\.)mimecast\.(com|co\.za)$/, 'Mimecast'],
  [/(^|\.)(pphosted|ppe-hosted)\.com$/, 'Proofpoint'],
  [/(^|\.)barracudanetworks\.com$/, 'Barracuda'],
  [/(^|\.)iphmx\.com$/, 'Cisco Secure Email'],
  [/(^|\.)messagelabs\.com$/, 'Broadcom Email Security'],
  [/(^|\.)trendmicro\.(com|eu)$/, 'Trend Micro'],
  [/(^|\.)sophos\.com$/, 'Sophos'],
  [/(^|\.)mailcontrol\.com$/, 'Forcepoint'],
  [/(^|\.)mxrecord\.(io|mx)$/, 'Cloudflare Email Security'],
];

/** The security gateway named by the MX hosts, or null when mail goes straight to the provider. */
export function gatewayOf(hosts: string[]): string | null {
  const names = hosts.map((host) => host.toLowerCase().replace(/\.$/, ''));
  for (const [pattern, name] of GATEWAYS) {
    if (names.some((host) => pattern.test(host))) return name;
  }
  return null;
}

export type DnsState = 'pass' | 'warn' | 'fail';
export interface DnsResult {
  state: DnsState;
  record: string | null;
  message: string;
}

export function readSpf(records: string[]): DnsResult {
  const found = records.filter((value) => /^v=spf1(\s|$)/i.test(value));
  const record = found[0] ?? null;
  if (!record) {
    return {
      state: 'fail',
      record,
      message: 'No SPF record. Add the one your provider gives you.',
    };
  }
  if (found.length > 1) {
    return { state: 'fail', record, message: 'More than one SPF record. Merge them into one.' };
  }
  if (/\s\+?all(\s|$)/i.test(record)) {
    return { state: 'fail', record, message: 'The record lets every server send for this domain.' };
  }
  if (!/\s[~-]all(\s|$)/i.test(record) && !/\sredirect=/i.test(record)) {
    return { state: 'warn', record, message: 'The record has no strict end. Use ~all or -all.' };
  }
  return { state: 'pass', record, message: 'SPF is set.' };
}

export function readDmarc(records: string[]): DnsResult {
  const record = records.find((value) => /^v=DMARC1\s*;/i.test(value)) ?? null;
  if (!record) {
    return { state: 'fail', record, message: 'No DMARC record. Start with v=DMARC1; p=none.' };
  }
  const policy = /;\s*p\s*=\s*(none|quarantine|reject)/i.exec(record)?.[1]?.toLowerCase();
  if (!policy) return { state: 'fail', record, message: 'The DMARC record has no valid policy.' };
  if (policy === 'none') {
    return { state: 'warn', record, message: 'DMARC only watches (p=none). Use quarantine later.' };
  }
  return { state: 'pass', record, message: `DMARC is set to ${policy}.` };
}

export function readDkim(records: string[], selector: string | null): DnsResult {
  const record = records.find((value) => /(^|;)\s*p\s*=/i.test(value)) ?? null;
  if (!record) {
    return {
      state: 'warn',
      record,
      message: selector
        ? `No DKIM key at the selector "${selector}".`
        : 'No DKIM key at the common selectors. Enter your selector to check it.',
    };
  }
  if (/(^|;)\s*p\s*=\s*(;|$)/i.test(record)) {
    return { state: 'fail', record, message: 'This DKIM key was revoked.' };
  }
  return { state: 'pass', record, message: `DKIM key found at the selector "${selector}".` };
}

const ROLES = new Set(
  'abuse admin billing contact help hello info jobs marketing no-reply noreply office postmaster sales support team webmaster'.split(
    ' ',
  ),
);
const DISPOSABLE = new Set(
  '10minutemail.com discard.email dispostable.com fakeinbox.com getnada.com guerrillamail.com maildrop.cc mailinator.com sharklasers.com temp-mail.org tempmail.com throwawaymail.com trashmail.com yopmail.com'.split(
    ' ',
  ),
);

/** Judges one address from the DNS facts of its domain. It never contacts the mailbox. */
export function judgeAddress(
  email: string,
  domain: { provider: string; hasMx: boolean; gateway?: string | null },
): { check: 'OK' | 'RISKY' | 'INVALID'; note: string } {
  const [local = '', host = ''] = email.toLowerCase().split('@');
  if (domain.provider === 'none') {
    return { check: 'INVALID', note: 'This domain cannot receive email.' };
  }
  if (DISPOSABLE.has(host)) return { check: 'RISKY', note: 'A temporary mailbox service.' };
  if (!domain.hasMx) return { check: 'RISKY', note: 'The domain has no mail server record.' };
  if (ROLES.has(local)) return { check: 'RISKY', note: 'A shared address, not one person.' };
  // A gateway does not make the address wrong, but it filters cold email harder.
  if (domain.gateway) {
    return { check: 'OK', note: `The domain accepts email, filtered by ${domain.gateway}.` };
  }
  return { check: 'OK', note: 'The domain accepts email.' };
}
