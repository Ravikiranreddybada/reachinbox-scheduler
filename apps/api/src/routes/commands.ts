import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { approvePlan, cancelPlan, createPlan } from '../services/commandCentre.js';

/**
 * Command centre (#01). Needs a signed-in person, never an API key: a plan is
 * approved by a human, and the steps run with that person's own session.
 */
const router = Router();
const requestSchema = z.object({ request: z.string().trim().min(3).max(600) });

const shape = (plan: Awaited<ReturnType<typeof prisma.commandPlan.findFirstOrThrow>>) => ({
  id: plan.id,
  request: plan.request,
  planner: plan.planner,
  steps: plan.steps,
  results: plan.results,
  status: plan.status,
  note: plan.note,
  createdAt: plan.createdAt,
  approvedAt: plan.approvedAt,
  finishedAt: plan.finishedAt,
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const plans = await prisma.commandPlan.findMany({
      where: { workspaceId: req.userId! },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({
      items: plans.map((plan) => ({ ...shape(plan), mine: plan.accountId === req.accountId })),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { request } = requestSchema.parse(req.body);
    const plan = await createPlan(req.userId!, req.accountId!, request);
    res.status(201).json({ ...shape(plan), mine: true });
  }),
);

router.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const plan = await approvePlan(req, id);
    res.json({ ...shape(plan), mine: true });
  }),
);

router.post(
  '/:id/cancel',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const exists = await prisma.commandPlan.count({ where: { id, workspaceId: req.userId! } });
    if (!exists) throw new HttpError(404, 'Plan not found');
    await cancelPlan(req.userId!, req.accountId!, id);
    res.status(204).end();
  }),
);

export default router;
