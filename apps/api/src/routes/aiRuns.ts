import type { AgentRun } from '@prisma/client';
import { Router } from 'express';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { redisRateLimit } from '../http/rateLimit.js';
import { prisma } from '../lib/infra.js';
import { recordAudit } from '../services/audit.js';
import { retryRun, startRun, stopRun } from '../services/campaignAgent/run.js';
import { agentBrief, type AgentState, NODES } from '../services/campaignAgent/state.js';

/** Runs of the campaign agents. They make a draft campaign; nothing here sends an email. */
const router = Router();
const LISTED_RUNS = 10;
const LISTED_LEFT_OUT = 50;

const startLimit = redisRateLimit({
  bucket: 'ai-run',
  limit: 5,
  windowMs: 60_000,
  subject: (req) => req.userId ?? 'anonymous',
});

/** What the screen shows. Lead ids and the full state stay on the server. */
function view(run: AgentRun) {
  const state = run.state as Partial<AgentState>;
  return {
    id: run.id,
    status: run.status,
    node: run.node,
    log: run.log,
    error: run.error,
    campaignId: run.campaignId,
    goal: (run.brief as { goal?: string }).goal ?? '',
    newFacts: state.newFacts ?? [],
    leftOut: (state.leftOut ?? []).slice(0, LISTED_LEFT_OUT),
    problems: run.status === 'DONE' ? (state.problems ?? []) : [],
    createdAt: run.createdAt,
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const runs = await prisma.agentRun.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'desc' },
      take: LISTED_RUNS,
    });
    res.json({ items: runs.map(view), agents: NODES });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const run = await prisma.agentRun.findFirst({ where: { id, userId: req.userId! } });
    if (!run) throw new HttpError(404, 'Run not found');
    res.json(view(run));
  }),
);

router.post(
  '/',
  startLimit,
  asyncHandler(async (req, res) => {
    const run = await startRun(req.userId!, agentBrief.parse(req.body));
    await recordAudit(req, 'ai.agents_started', {}, req.userId!, run.id);
    res.status(202).json(view(run));
  }),
);

router.post(
  '/:id/retry',
  startLimit,
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await retryRun(req.userId!, id);
    res.status(202).json({ id });
  }),
);

router.post(
  '/:id/stop',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await stopRun(req.userId!, id);
    res.json({ id });
  }),
);

export default router;
