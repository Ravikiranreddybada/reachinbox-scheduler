import { describe, expect, it } from 'vitest';
import { pageFacts, plainSummary, websiteOf } from './pageFacts.js';

const html = `<html><head><title>Acme &amp; Co</title>
<meta name="description" content="We make rockets for small teams.">
<script>alert(1)</script></head>
<body><nav>Home About</nav><h1>Rockets</h1><p>Built in Oslo.</p><footer>© Acme</footer></body></html>`;

describe('pageFacts', () => {
  it('reads title, description and the visible text only', () => {
    expect(pageFacts(html)).toEqual({
      title: 'Acme & Co',
      description: 'We make rockets for small teams.',
      text: 'Rockets Built in Oslo.',
    });
  });

  it('uses the first words when there is no description', () => {
    const facts = { title: '', description: '', text: 'word '.repeat(200).trim() };
    const summary = plainSummary(facts);
    expect(summary.endsWith('…')).toBe(true);
    expect(summary.length).toBeLessThanOrEqual(401);
  });

  it('finds the site to read', () => {
    expect(websiteOf({ website: 'acme.io', email: '' })).toBe('https://acme.io/');
    expect(websiteOf({ website: '', email: 'ana@acme.io' })).toBe('https://acme.io/');
    expect(websiteOf({ website: '', email: 'ana@gmail.com' })).toBeNull();
    expect(websiteOf({ website: 'not a url', email: '' })).toBeNull();
  });
});
