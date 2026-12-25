import { describe, expect, it } from 'vitest';
import { redirectError } from './redirectErrors';

describe('redirectError', () => {
  it('gives our own sentence for a known code', () => {
    expect(redirectError('google_failed')).toBe('Google sign-in failed. Please try again.');
  });

  it('never shows text that came with the address', () => {
    for (const text of ['Your account is locked. Call support.', 'toString', '__proto__']) {
      expect(redirectError(text)).toBe('Something went wrong. Please try again.');
    }
  });

  it('is empty without an error', () => {
    expect(redirectError(null)).toBe('');
  });
});
