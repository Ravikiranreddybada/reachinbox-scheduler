import { describe, expect, it } from 'vitest';
import { keptParts } from './rewrite.js';

describe('keptParts', () => {
  it('lists variables, condition tags and links, ignoring spaces inside braces', () => {
    const html =
      '<p>Hi {{ firstName }}, see <a href="https://cal.example/me">this</a>{% if company %} at {{company}}{% endif %}</p>';
    expect(keptParts(html)).toEqual(
      [
        'https://cal.example/me',
        '{%endif%}',
        '{%ifcompany%}',
        '{{company}}',
        '{{firstName}}',
      ].sort(),
    );
  });

  it('notices a lost variable or a changed link', () => {
    const before = keptParts('<p>Hi {{firstName}} <a href="https://a.example">x</a></p>');
    expect(keptParts('<p>Hi there <a href="https://a.example">x</a></p>')).not.toEqual(before);
    expect(keptParts('<p>Hi {{firstName}} <a href="https://b.example">x</a></p>')).not.toEqual(
      before,
    );
    expect(keptParts('<p>Hello {{firstName}}! <a href="https://a.example">y</a></p>')).toEqual(
      before,
    );
  });
});
