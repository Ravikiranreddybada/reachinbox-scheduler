import { describe, expect, it } from 'vitest';
import config from './next.config';

describe('web security headers', () => {
  it('sends them on every page and hides the framework name', async () => {
    const [rule] = await config.headers!();
    const headers = new Map(rule!.headers.map((row) => [row.key.toLowerCase(), row.value]));

    expect(rule!.source).toBe('/:path*');
    expect(headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(headers.get('x-frame-options')).toBe('DENY');
    expect(headers.get('strict-transport-security')).toMatch(/max-age=\d{7,}/);
    expect(headers.get('x-content-type-options')).toBe('nosniff');
    expect(config.poweredByHeader).toBe(false);
  });
});
