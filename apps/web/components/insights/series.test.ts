import { describe, expect, it } from 'vitest';
import { fillDays } from './series';

describe('fillDays', () => {
  it('adds the days without events, also across a clock change', () => {
    const days = fillDays([{ day: '2026-03-29', sent: 4 }], '2026-03-28', '2026-03-30');
    expect(days.map(({ day, sent, replied }) => [day, sent, replied])).toEqual([
      ['2026-03-28', 0, 0],
      ['2026-03-29', 4, 0],
      ['2026-03-30', 0, 0],
    ]);
  });

  it('returns nothing when the dates are reversed', () => {
    expect(fillDays([], '2026-03-30', '2026-03-28')).toEqual([]);
  });
});
