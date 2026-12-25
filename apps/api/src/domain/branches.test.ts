import { describe, expect, it } from 'vitest';
import {
  branchProblems,
  firstBranchStep,
  nextStepOf,
  orderSteps,
  ruleBefore,
  type BranchStep,
} from './branches.js';

const step = (position: number, branch = 'A', branchOn: BranchStep['branchOn'] = null) => ({
  position,
  branch,
  branchOn,
});
const on = { stopOnReply: true, openTracking: true, linkTracking: true };

describe('branches', () => {
  const steps = [step(0), step(1, 'A', 'OPENED'), step(2), step(3, 'B'), step(4, 'B')];

  it('walks each path in order', () => {
    expect(nextStepOf(steps, 0)?.position).toBe(1);
    expect(nextStepOf(steps, 1)?.position).toBe(2);
    expect(nextStepOf(steps, 2)).toBeUndefined();
    expect(nextStepOf(steps, 3)?.position).toBe(4);
    expect(nextStepOf(steps, 4)).toBeUndefined();
  });

  it('leads from a last main step with a rule into branch B', () => {
    const tail = [step(0), step(1, 'A', 'CLICKED'), step(2, 'B')];
    expect(nextStepOf(tail, 1)?.position).toBe(2);
    expect(firstBranchStep(tail)?.position).toBe(2);
  });

  it('finds the rule to check before an email', () => {
    expect(ruleBefore(steps, 1)).toBeNull();
    expect(ruleBefore(steps, 2)).toBe('OPENED');
    const tail = [step(0), step(1, 'A', 'REPLIED'), step(2, 'B')];
    expect(ruleBefore(tail, 2)).toBe('REPLIED');
  });

  it('puts main steps first and keeps order inside a path', () => {
    const ordered = orderSteps([
      { id: 'b1', branch: 'B' },
      { id: 'a1', branch: 'A' },
      { id: 'b2', branch: 'B' },
      { id: 'a2' },
    ]);
    expect(ordered.map((item) => item.id)).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('explains what blocks a launch', () => {
    expect(branchProblems(steps, { ...on, stopOnReply: false })).toEqual([]);
    expect(branchProblems([step(0), step(1, 'B')], on)[0]).toMatch(/no main-path step/);
    expect(branchProblems([step(0, 'A', 'OPENED')], on)[0]).toMatch(/no steps/);
    const replied = [step(0, 'A', 'REPLIED'), step(1, 'B')];
    expect(branchProblems(replied, on)[0]).toMatch(/Stop on reply/);
    const tracked = [step(0, 'A', 'OPENED'), step(1, 'A', 'CLICKED'), step(2, 'B')];
    expect(
      branchProblems(tracked, { ...on, openTracking: false, linkTracking: false }),
    ).toHaveLength(2);
  });
});
