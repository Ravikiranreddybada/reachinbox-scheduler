import { describe, expect, it } from 'vitest';
import { gatewayOf, judgeAddress, providerOf, readDkim, readDmarc, readSpf } from './mailDns.js';
import { renderBody, renderSubject } from './personalize.js';
import { effectiveDailyLimit } from './ramp.js';
import { spin } from './spintax.js';

const lead = {
  email: 'a@b.co',
  firstName: '{x|y}',
  lastName: '',
  company: '',
  title: '',
  location: '',
  phone: '',
  website: '',
  linkedin: '',
  custom: {},
};

describe('spintax', () => {
  it('gives the same text for one seed and other texts for other seeds', () => {
    const text = '{Hi|Hello|Hey} there';
    expect(spin(text, 'a')).toBe(spin(text, 'a'));
    const all = new Set(Array.from({ length: 50 }, (_, i) => spin(text, String(i))));
    expect(all).toEqual(new Set(['Hi there', 'Hello there', 'Hey there']));
  });
  it('handles nested groups and leaves other braces alone', () => {
    expect(['a c', 'b c']).toContain(spin('{{a|b}|b} c', 's'));
    expect(spin('{no choice} {{firstName|there}}', 's')).toBe('{no choice} {{firstName|there}}');
  });
  it('never reads a choice from lead data', () => {
    expect(renderSubject('Hi {{firstName}}', lead, 's')).toBe('Hi {x|y}');
    expect(['Hi there', 'Yo there']).toContain(renderBody('{Hi|Yo} {{company|there}}', lead, 's'));
  });
});

describe('mail DNS', () => {
  it('finds the provider', () => {
    expect(providerOf(['ASPMX.L.GOOGLE.COM.'])).toBe('google');
    expect(providerOf(['contoso-com.mail.protection.outlook.com'])).toBe('microsoft');
    expect(providerOf(['mx.evilgoogle.com'])).toBe('other');
    expect(providerOf([''])).toBe('none');
  });
  it('finds a security gateway in front of the mailbox', () => {
    expect(gatewayOf(['us-smtp-inbound-1.mimecast.com.'])).toBe('Mimecast');
    expect(gatewayOf(['mx0a-001b2d01.pphosted.com'])).toBe('Proofpoint');
    expect(gatewayOf(['acme.iphmx.com'])).toBe('Cisco Secure Email');
    expect(gatewayOf(['ASPMX.L.GOOGLE.COM.'])).toBeNull();
    // A look-alike name is not the gateway.
    expect(gatewayOf(['mx.notmimecast.com'])).toBeNull();
  });
  it('judges SPF, DMARC and DKIM records', () => {
    expect(readSpf([]).state).toBe('fail');
    expect(readSpf(['v=spf1 include:_spf.google.com ~all']).state).toBe('pass');
    expect(readSpf(['v=spf1 +all']).state).toBe('fail');
    expect(readSpf(['v=spf1 -all', 'v=spf1 ~all']).state).toBe('fail');
    expect(readSpf(['v=spf1 mx']).state).toBe('warn');
    expect(readDmarc(['v=DMARC1; p=none']).state).toBe('warn');
    expect(readDmarc(['v=DMARC1; p=reject; sp=none']).state).toBe('pass');
    expect(readDmarc(['v=DMARC1; sp=reject']).state).toBe('fail');
    expect(readDkim(['v=DKIM1; k=rsa; p=MIGf'], 's1').state).toBe('pass');
    expect(readDkim(['v=DKIM1; p='], 's1').state).toBe('fail');
    expect(readDkim([], null).state).toBe('warn');
  });
  it('judges addresses', () => {
    const google = { provider: 'google', hasMx: true };
    expect(judgeAddress('ann@b.co', google).check).toBe('OK');
    expect(judgeAddress('info@b.co', google).check).toBe('RISKY');
    expect(judgeAddress('a@mailinator.com', google).check).toBe('RISKY');
    expect(judgeAddress('a@b.co', { provider: 'none', hasMx: false }).check).toBe('INVALID');
  });
});

it('raises the daily limit each day until the full limit', () => {
  const sender = {
    dailyLimit: 30,
    rampStartedAt: new Date('2026-12-01T22:00:00Z'),
    rampStart: 10,
    rampStep: 5,
  };
  const on = (date: string) => effectiveDailyLimit(sender, new Date(date));
  expect(on('2026-12-01T23:00:00Z')).toBe(10);
  expect(on('2026-12-02T01:00:00Z')).toBe(15);
  expect(on('2026-12-20T00:00:00Z')).toBe(30);
  expect(effectiveDailyLimit({ ...sender, rampStartedAt: null }, new Date())).toBe(30);
});
