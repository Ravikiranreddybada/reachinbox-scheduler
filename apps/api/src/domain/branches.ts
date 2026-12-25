/**
 * Sequence branches. Steps on path "A" run for everyone. A main-path step can
 * carry a rule ("opened", "clicked", "replied"): a lead who meets it before the
 * next email is due moves to path "B" and gets the B steps instead.
 *
 * Positions stay unique across both paths. A steps come first, then B steps,
 * so a lead's emails always go up in position.
 */

export type Branch = 'A' | 'B';
export type BranchRule = 'OPENED' | 'CLICKED' | 'REPLIED';

export interface BranchStep {
  position: number;
  branch: string;
  branchOn: BranchRule | null;
}

export const RULE_TEXT: Record<BranchRule, string> = {
  OPENED: 'opened an email',
  CLICKED: 'clicked a link',
  REPLIED: 'replied',
};

const byPosition = <T extends BranchStep>(steps: readonly T[]) =>
  [...steps].sort((a, b) => a.position - b.position);

export const branchOf = (step: Pick<BranchStep, 'branch'>): Branch =>
  step.branch === 'B' ? 'B' : 'A';

/** The first step of path B, or undefined when the campaign has none. */
export function firstBranchStep<T extends BranchStep>(steps: readonly T[]): T | undefined {
  return byPosition(steps).find((step) => branchOf(step) === 'B');
}

/**
 * The step after `position` on the same path. After the last main-path step,
 * a rule on that step leads to the first B step: it only goes out when the
 * lead met the rule.
 */
export function nextStepOf<T extends BranchStep>(
  steps: readonly T[],
  position: number,
): T | undefined {
  const sorted = byPosition(steps);
  const current = sorted.find((step) => step.position === position);
  const path = current ? branchOf(current) : 'A';
  const next = sorted.find((step) => branchOf(step) === path && step.position > position);
  if (next) return next;
  if (path === 'A' && current?.branchOn) return firstBranchStep(sorted);
  return undefined;
}

/**
 * The rule to check before the email of step `position` goes to a lead who is
 * still on path A: the rule of the main-path step just before it. For the
 * first B step that is the last main-path step.
 */
export function ruleBefore(steps: readonly BranchStep[], position: number): BranchRule | null {
  const sorted = byPosition(steps);
  const current = sorted.find((step) => step.position === position);
  if (!current) return null;
  const main = sorted.filter((step) => branchOf(step) === 'A');
  if (branchOf(current) === 'B') return main.at(-1)?.branchOn ?? null;
  return main.filter((step) => step.position < position).at(-1)?.branchOn ?? null;
}

/** Puts main-path steps first and keeps the order inside each path. */
export function orderSteps<T extends { branch?: string }>(steps: readonly T[]): T[] {
  return [
    ...steps.filter((step) => step.branch !== 'B'),
    ...steps.filter((step) => step.branch === 'B'),
  ];
}

/** Plain-language reasons why these steps cannot launch. */
export function branchProblems(
  steps: readonly BranchStep[],
  options: { stopOnReply: boolean; openTracking: boolean; linkTracking: boolean },
): string[] {
  const problems: string[] = [];
  const sorted = byPosition(steps);
  if (sorted[0] && branchOf(sorted[0]) === 'B') {
    problems.push('The first step must be on the main path, not on branch B.');
  }
  const rules = sorted.filter((step) => branchOf(step) === 'A' && step.branchOn);
  const hasB = sorted.some((step) => branchOf(step) === 'B');
  if (hasB && !rules.length) {
    problems.push('Branch B has steps, but no main-path step has a rule that leads to it.');
  }
  if (rules.length && !hasB) {
    problems.push('A step has a branch rule, but branch B has no steps.');
  }
  const used = new Set(rules.map((step) => step.branchOn));
  if (used.has('REPLIED') && options.stopOnReply) {
    problems.push('The "replied" branch needs "Stop on reply" turned off.');
  }
  if (used.has('OPENED') && !options.openTracking) {
    problems.push('The "opened" branch needs open tracking turned on.');
  }
  if (used.has('CLICKED') && !options.linkTracking) {
    problems.push('The "clicked" branch needs link tracking turned on.');
  }
  return problems;
}
