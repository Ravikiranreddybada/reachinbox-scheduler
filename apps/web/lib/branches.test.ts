import { describe, expect, it } from 'vitest';
import { copyRestToBranch, copyStep, moveStep, moveWithin, orderSteps } from './branches';
import type { Step } from './models';

const step = (key: string, branch: 'A' | 'B' = 'A', branchOn: Step['branchOn'] = null) => ({
  key,
  id: `id-${key}`,
  branch,
  branchOn,
  waitDays: 2,
  variants: [{ id: `v-${key}`, subject: key, body: '', enabled: true }],
});

describe('branch helpers', () => {
  const steps = [step('a1', 'A', 'OPENED'), step('a2'), step('a3'), step('b1', 'B')];

  it('orders the main path first', () => {
    expect(orderSteps([step('b'), step('x', 'B'), step('y')]).map((s) => s.key)).toEqual([
      'b',
      'y',
      'x',
    ]);
  });

  it('moves a step to the other path and drops its rule there', () => {
    const moved = moveStep(steps, 'a1', 'B');
    expect(moved.map((s) => [s.key, s.branch, s.branchOn])).toEqual([
      ['a2', 'A', null],
      ['a3', 'A', null],
      ['b1', 'B', null],
      ['a1', 'B', null],
    ]);
  });

  it('copies a step without its IDs', () => {
    const copied = copyStep(steps, 'a2', 'B');
    const copy = copied.at(-1)!;
    expect(copy).toMatchObject({ branch: 'B', id: undefined });
    expect(copy.key).not.toBe('a2');
    expect(copy.variants[0]!.id).toBeUndefined();
  });

  it('copies the rest of the main path into branch B', () => {
    const copied = copyRestToBranch(steps, 'a1');
    expect(copied.filter((s) => s.branch === 'B').map((s) => s.variants[0]!.subject)).toEqual([
      'b1',
      'a2',
      'a3',
    ]);
  });

  it('reorders inside one path only', () => {
    expect(moveWithin(steps, 'A', 2, 0).map((s) => s.key)).toEqual(['a3', 'a1', 'a2', 'b1']);
    expect(moveWithin(steps, 'B', 0, 0)).toBe(steps);
  });
});
