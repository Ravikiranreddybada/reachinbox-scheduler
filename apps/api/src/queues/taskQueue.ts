import { Queue } from 'bullmq';
import { redis } from '../lib/infra.js';

export const TASK_QUEUE = 'tasks';

/**
 * Background work on leads. PostgreSQL holds every task as a row (PENDING);
 * a job only points at it, so a lost job is queued again from the row.
 */
export type TaskJob =
  | { kind: 'research'; leadId: string }
  | { kind: 'aiValue'; valueId: string }
  /** `due` is set for a timed refresh; a run whose `due` no longer matches is stale. */
  | { kind: 'sheetSync'; sheetId: string; due?: number }
  | { kind: 'hubspotSync'; syncId: string }
  | { kind: 'agentRun'; runId: string };

export const taskQueue = new Queue<TaskJob, void, TaskJob['kind']>(TASK_QUEUE, {
  connection: redis,
  defaultJobOptions: {
    attempts: 4,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: { age: 24 * 3600, count: 5_000 },
    removeOnFail: { age: 7 * 24 * 3600, count: 5_000 },
  },
});

/**
 * A free Gemini key allows only a few requests per minute, so a long column
 * waits its turn: about once a minute, for up to 40 minutes.
 */
const AI_VALUE_TRIES = {
  attempts: 40,
  backoff: { type: 'fixed', delay: 60_000, jitter: 0.5 },
};

/**
 * Each job ID names one request, so the same request is queued once. `first`
 * puts work a person waits for in front of long lists of small jobs.
 */
export async function enqueueTasks(
  jobs: Array<{ id: string; data: TaskJob; delay?: number; first?: boolean }>,
): Promise<void> {
  if (!jobs.length) return;
  await taskQueue.addBulk(
    jobs.map(({ id, data, delay, first }) => ({
      name: data.kind,
      data,
      opts: {
        ...(data.kind === 'aiValue' ? AI_VALUE_TRIES : {}),
        jobId: id,
        ...(delay ? { delay } : {}),
        ...(first ? { lifo: true } : {}),
      },
    })),
  );
}
