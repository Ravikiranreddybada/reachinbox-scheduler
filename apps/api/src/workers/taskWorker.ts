import { Worker } from 'bullmq';
import { env } from '../config/env.js';
import { prisma, redis } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { enqueueTasks, TASK_QUEUE, type TaskJob } from '../queues/taskQueue.js';
import { aiValueGaveUp, runAiValue } from '../services/aiColumns.js';
import { agentGaveUp, recoverRuns, runAgents } from '../services/campaignAgent/run.js';
import { hubspotGaveUp, recoverHubspot, runHubspotSync } from '../services/hubspot.js';
import { ensureSheetJobs, syncSheet } from '../services/leadSheets.js';
import { runResearch } from '../services/research.js';

export async function runTask(task: TaskJob): Promise<void> {
  if (task.kind === 'research') return runResearch(task.leadId);
  if (task.kind === 'aiValue') return runAiValue(task.valueId);
  if (task.kind === 'hubspotSync') return runHubspotSync(task.syncId);
  if (task.kind === 'agentRun') return runAgents(task.runId);
  return syncSheet(task.sheetId, task.due);
}

/** Research, AI columns and sheet refreshes. Few at a time, so a 1 GB server stays calm. */
export function createTaskWorker() {
  const worker = new Worker<TaskJob, void, TaskJob['kind']>(
    TASK_QUEUE,
    (job) => runTask(job.data),
    {
      connection: redis,
      autorun: false,
      concurrency: env.ENRICH_CONCURRENCY,
    },
  );
  worker.on('error', (error) => logger.error({ event: 'task_worker.error', err: error }));
  worker.on('failed', (job, error) => {
    logger.warn({ event: 'task.failed', kind: job?.data.kind, err: error });
    const last = job && job.attemptsMade >= (job.opts.attempts ?? 1);
    if (last && job.data.kind === 'hubspotSync') void hubspotGaveUp(job.data.syncId, error);
    if (last && job.data.kind === 'aiValue') void aiValueGaveUp(job.data.valueId, error);
    if (last && job.data.kind === 'agentRun') void agentGaveUp(job.data.runId, error);
  });
  return worker;
}

/**
 * PostgreSQL is the source of truth: PENDING rows get their job again after a
 * restart or a Redis wipe, and timed sheet refreshes are planned again.
 */
export async function recoverTasks(): Promise<{
  research: number;
  values: number;
  sheets: number;
  hubspot: number;
  agents: number;
}> {
  const [research, values] = await Promise.all([
    prisma.leadResearch.findMany({
      where: { status: 'PENDING' },
      select: { leadId: true, updatedAt: true },
    }),
    prisma.leadAiValue.findMany({
      where: { status: 'PENDING' },
      select: { id: true, updatedAt: true },
    }),
  ]);
  await enqueueTasks([
    ...research.map((row) => ({
      id: `research:${row.leadId}:${row.updatedAt.getTime()}`,
      data: { kind: 'research' as const, leadId: row.leadId },
    })),
    ...values.map((row) => ({
      id: `ai-value:${row.id}:${row.updatedAt.getTime()}`,
      data: { kind: 'aiValue' as const, valueId: row.id },
    })),
  ]);
  const [sheets, hubspot, agents] = await Promise.all([
    ensureSheetJobs(),
    recoverHubspot(),
    recoverRuns(),
  ]);
  return { research: research.length, values: values.length, sheets, hubspot, agents };
}
