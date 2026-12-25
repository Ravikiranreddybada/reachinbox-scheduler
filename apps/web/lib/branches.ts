import type { Step } from './models';

type Keyed = Step & { key: string };

export const branchOf = (step: Pick<Step, 'branch'>) => (step.branch === 'B' ? 'B' : 'A');

/** Main-path steps first, as the server stores them. Order inside each path is kept. */
export const orderSteps = <T extends Step>(steps: T[]): T[] => [
  ...steps.filter((step) => branchOf(step) === 'A'),
  ...steps.filter((step) => branchOf(step) === 'B'),
];

/** A copy that the server stores as new: no IDs, a new key. */
const copyOf = <T extends Keyed>(step: T, branch: 'A' | 'B'): T => ({
  ...step,
  id: undefined,
  key: crypto.randomUUID(),
  branch,
  branchOn: branch === 'A' ? step.branchOn : null,
  variants: step.variants.map(({ id: _id, ...variant }) => variant),
});

/** Moves a step to the end of the other path. A rule only stays on a main-path step. */
export function moveStep<T extends Keyed>(steps: T[], key: string, branch: 'A' | 'B'): T[] {
  const step = steps.find((item) => item.key === key);
  if (!step || branchOf(step) === branch) return steps;
  const moved = { ...step, branch, branchOn: branch === 'A' ? step.branchOn : null };
  return orderSteps([...steps.filter((item) => item.key !== key), moved]);
}

/** Adds a copy of a step at the end of a path. */
export const copyStep = <T extends Keyed>(steps: T[], key: string, branch: 'A' | 'B'): T[] => {
  const step = steps.find((item) => item.key === key);
  return step ? orderSteps([...steps, copyOf(step, branch)]) : steps;
};

/** Copies the main-path steps after `key` into branch B, as a start for its own wording. */
export function copyRestToBranch<T extends Keyed>(steps: T[], key: string): T[] {
  const main = steps.filter((item) => branchOf(item) === 'A');
  const from = main.findIndex((item) => item.key === key);
  const rest = main.slice(from + 1).map((item) => ({ ...copyOf(item, 'B'), branchOn: null }));
  return orderSteps([...steps, ...rest]);
}

/** Reorders one path and leaves the other alone. */
export function moveWithin<T extends Step>(
  steps: T[],
  branch: 'A' | 'B',
  from: number,
  to: number,
): T[] {
  const path = steps.filter((step) => branchOf(step) === branch);
  const other = steps.filter((step) => branchOf(step) !== branch);
  const moved = path[from];
  if (!moved || from === to) return steps;
  const rest = path.filter((_, index) => index !== from);
  const next = [...rest.slice(0, to), moved, ...rest.slice(to)];
  return branch === 'A' ? [...next, ...other] : [...other, ...next];
}
