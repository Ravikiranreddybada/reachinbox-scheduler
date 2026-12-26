import { type AgentRun, Prisma } from '@prisma/client';
import { cleanSubject, emailHtml, waitDaysOf } from '../../domain/draftCheck.js';
import { publishEvent } from '../../events/publisher.js';
import { HttpError } from '../../http/errors.js';
import { sanitizeEmailHtml } from '../../lib/html.js';
import { prisma } from '../../lib/infra.js';
import { logger } from '../../lib/logger.js';
import { enqueueTasks } from '../../queues/taskQueue.js';
import { notify } from '../activity.js';
import { aiEnabledFor, isShortLimit } from '../ai.js';
import { newSequenceData } from '../newCampaign.js';
import { AGENTS, count } from './agents.js';
import {
  type AgentBrief,
  agentBrief,
  type AgentLogLine,
  type AgentNode,
  type AgentState,
  emptyState,
  NODES,
} from './state.js';

const json = (value: unknown) => value as Prisma.InputJsonValue;
/** Each try of a run has one job, however often it is queued. */
const jobFor = (run: Pick<AgentRun, 'id' | 'attempt'>) => ({
  id: `agent:${run.id}:${run.attempt}`,
  data: { kind: 'agentRun' as const, runId: run.id },
  first: true,
});
const line = (agent: AgentNode, text: string): AgentLogLine => ({
  agent,
  text: text.slice(0, 2_000),
  at: new Date().toISOString(),
});

const BUSY = new HttpError(
  409,
  'The agents work on another campaign now. Wait until it is ready, or stop it.',
  'AGENT_BUSY',
);
const retryLater = (error: unknown): error is HttpError =>
  isShortLimit(error) || (error instanceof HttpError && error.status === 502);
const UNKNOWN = 'Something went wrong here. Try again.';
const isTaken = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Starts the agents. They only ever make a draft: a person launches it. */
export async function startRun(userId: string, brief: AgentBrief): Promise<AgentRun> {
  if (!(await aiEnabledFor(userId))) {
    throw new HttpError(
      503,
      'AI is off. Add a Gemini key in Settings › Integrations.',
      'AI_NOT_CONFIGURED',
    );
  }
  if (brief.listId && !(await prisma.leadList.count({ where: { id: brief.listId, userId } }))) {
    throw new HttpError(404, 'Lead list not found');
  }
  try {
    const run = await prisma.agentRun.create({
      data: { userId, brief: json(brief), node: NODES[0], state: json(emptyState) },
    });
    await enqueueTasks([jobFor(run)]);
    return run;
  } catch (error) {
    if (isTaken(error)) throw BUSY;
    throw error;
  }
}

/** Goes on from the agent that failed. What the agents before it did is kept. */
export async function retryRun(userId: string, id: string): Promise<void> {
  try {
    const [run] = await prisma.agentRun.updateManyAndReturn({
      where: { id, userId, status: 'FAILED' },
      data: { status: 'RUNNING', error: '', attempt: { increment: 1 } },
    });
    if (!run) throw new HttpError(404, 'There is no failed run to try again.');
    await enqueueTasks([jobFor(run)]);
  } catch (error) {
    if (isTaken(error)) throw BUSY;
    throw error;
  }
}

export async function stopRun(userId: string, id: string): Promise<void> {
  const done = await prisma.agentRun.updateMany({
    where: { id, userId, status: 'RUNNING' },
    data: { status: 'CANCELLED' },
  });
  if (!done.count) throw new HttpError(404, 'This run is not working any more.');
}

/** Makes the draft campaign and ends the run in one transaction, so a second try makes no second one. */
async function build(run: AgentRun, brief: AgentBrief, state: AgentState): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: run.userId } });
    const [senders, leads] = await Promise.all([
      tx.sender.findMany({ where: { userId: run.userId, active: true }, select: { id: true } }),
      tx.lead.findMany({
        where: { userId: run.userId, id: { in: state.leadIds } },
        select: { id: true },
      }),
    ]);
    const campaign = await tx.campaign.create({
      data: {
        ...newSequenceData(user, {
          name: state.plan?.name ?? 'AI campaign',
          timezone: brief.timezone,
          idempotencyKey: `agent:${run.id}`,
          aiReplyDrafts: brief.replyDrafts,
        }),
        senders: { create: senders.map(({ id }) => ({ senderId: id })) },
        leads: { create: leads.map(({ id }) => ({ leadId: id })) },
        steps: {
          create: state.emails.map((email, position) => ({
            position,
            waitDays: waitDaysOf(email, position),
            variants: {
              create: {
                position: 0,
                subject: cleanSubject(email.subject),
                body: sanitizeEmailHtml(emailHtml(email, position === 0 && brief.firstLines)),
              },
            },
          })),
        },
      },
    });
    const note = `Made the draft "${campaign.name}" with ${count(state.emails.length, 'email')}, ${count(leads.length, 'lead')} and ${count(senders.length, 'email account')}. Nothing is sent until you launch it.`;
    const ended = await tx.agentRun.updateMany({
      where: { id: run.id, status: 'RUNNING', node: 'build' },
      data: {
        status: 'DONE',
        error: '',
        campaignId: campaign.id,
        log: json([...(run.log as unknown as AgentLogLine[]), line('build', note)]),
      },
    });
    // Stopped or finished meanwhile: undo the campaign too.
    if (!ended.count) throw new HttpError(409, 'The run was stopped.', 'RUN_STOPPED');
    return campaign.id;
  });
}

async function fail(run: Pick<AgentRun, 'id' | 'userId'>, message: string): Promise<void> {
  const done = await prisma.agentRun.updateMany({
    where: { id: run.id, status: 'RUNNING' },
    data: { status: 'FAILED', error: message.slice(0, 500) },
  });
  if (!done.count) return;
  publishEvent(run.userId, { type: 'agent.updated', runId: run.id });
  await notify(run.userId, {
    type: 'agent.failed',
    title: 'The AI agents stopped',
    body: message.slice(0, 300),
    href: '/ai',
  });
}

/**
 * Runs the agents one after another in the worker. The row keeps the state
 * after each agent, so a restart or a busy Gemini costs at most one step.
 */
export async function runAgents(runId: string): Promise<void> {
  // A rewrite adds two steps, so the loop is longer than the list of agents but never endless.
  for (;;) {
    const run = await prisma.agentRun.findUnique({ where: { id: runId } });
    if (!run || run.status !== 'RUNNING') return;
    const node = run.node as AgentNode;
    const brief = agentBrief.parse(run.brief);
    const state: AgentState = { ...emptyState, ...(run.state as Partial<AgentState>) };
    try {
      if (node === 'build') {
        const campaignId = await build(run, brief, state);
        publishEvent(run.userId, { type: 'agent.updated', runId });
        await notify(run.userId, {
          type: 'agent.done',
          title: `Your campaign "${state.plan?.name ?? 'AI campaign'}" is ready to check`,
          body: 'The agents made a draft. Read it, then launch it.',
          href: `/campaign/${campaignId}`,
        });
        return;
      }
      const { patch, note, next } = await AGENTS[node](run.userId, brief, state);
      const saved = await prisma.agentRun.updateMany({
        where: { id: runId, status: 'RUNNING', node, updatedAt: run.updatedAt },
        data: {
          node: next,
          error: '',
          state: json({ ...state, ...patch }),
          log: json([...(run.log as unknown as AgentLogLine[]), line(node, note)]),
        },
      });
      // Someone stopped the run, or a second worker was faster.
      if (!saved.count) return;
      publishEvent(run.userId, { type: 'agent.updated', runId });
    } catch (error) {
      if (error instanceof HttpError && error.code === 'RUN_STOPPED') return;
      // Over the limit or a short failure at Google: the queue tries this agent again later.
      if (retryLater(error)) {
        await prisma.agentRun.updateMany({
          where: { id: runId, status: 'RUNNING', node },
          data: { error: error.message.slice(0, 500) },
        });
        publishEvent(run.userId, { type: 'agent.updated', runId });
        throw error;
      }
      logger.warn({ event: 'agent.failed', runId, node, err: error });
      await fail(run, error instanceof HttpError ? error.message : UNKNOWN);
      return;
    }
  }
}

/** The queue gave up after its last try. */
export async function agentGaveUp(runId: string, error: Error): Promise<void> {
  const run = await prisma.agentRun.findUnique({ where: { id: runId } });
  if (run) await fail(run, error instanceof HttpError ? error.message : UNKNOWN);
}

/** Runs that a restart or a Redis wipe left without a job. */
export async function recoverRuns(): Promise<number> {
  const rows = await prisma.agentRun.findMany({
    where: { status: 'RUNNING' },
    select: { id: true, attempt: true },
  });
  await enqueueTasks(rows.map(jobFor));
  return rows.length;
}
