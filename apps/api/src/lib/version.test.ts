import { describe, expect, it } from 'vitest';
import { parseVersion } from './version.js';

describe('parseVersion', () => {
  it('reads the commit that git archive writes into the file', () => {
    expect(parseVersion('a1b2c3d\n')).toBe('a1b2c3d');
  });

  it('says unknown in a working copy, where nothing was filled in', () => {
    expect(parseVersion('$Format:%h$\n')).toBe('unknown');
    expect(parseVersion('')).toBe('unknown');
  });
});
