import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { accountSettings } from '../services/accountSettings.js';
import { assertOwner } from '../services/deals.js';

/** The mini pipeline (#33): deals with a stage, value, owner and notes, and won or lost. */
const router = Router();
const MAX_SHOWN = 1_000;

const settingsOf = async (userId: string) =>
  accountSettings.parse((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).settings);

const fields = z.object({
  name: z.string().trim().min(1).max(200),
  stage: z.string().trim().min(1).max(40),
  value: z.number().int().min(0).max(1_000_000_000),
  ownerId: z.string().cuid().nullable(),
  notes: z.string().max(20_000),
  status: z.enum(['OPEN', 'WON', 'LOST']),
  leadId: z.string().cuid().nullable(),
});

async function checkLinks(userId: string, body: Partial<z.infer<typeof fields>>) {
  if (body.stage !== undefined && !(await settingsOf(userId)).pipelineStages.includes(body.stage)) {
    throw new HttpError(400, 'Choose one of the pipeline stages.');
  }
  await assertOwner(userId, body.ownerId);
  if (body.leadId && !(await prisma.lead.count({ where: { id: body.leadId, userId } }))) {
    throw new HttpError(404, 'Lead not found');
  }
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        status: z.enum(['OPEN', 'WON', 'LOST']).optional(),
        ownerId: z.string().cuid().optional(),
      })
      .parse(req.query);
    const userId = req.userId!;
    const settings = await settingsOf(userId);
    const where = {
      userId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.ownerId ? { ownerId: query.ownerId } : {}),
    };
    const [items, totals] = await Promise.all([
      prisma.deal.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        take: MAX_SHOWN,
        include: {
          lead: {
            select: { id: true, email: true, firstName: true, lastName: true, company: true },
          },
          thread: { select: { id: true, subject: true, tag: true } },
        },
      }),
      prisma.deal.groupBy({
        by: ['status', 'stage'],
        where: { userId },
        _count: { _all: true },
        _sum: { value: true },
      }),
    ]);
    res.json({
      stages: settings.pipelineStages,
      items,
      totals: totals.map((row) => ({
        status: row.status,
        stage: row.stage,
        count: row._count._all,
        value: row._sum.value ?? 0,
      })),
    });
  }),
);

/** People who can own a deal: the workspace's owner and its members. */
router.get(
  '/owners',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const workspace = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        ownerId: true,
        members: { select: { user: { select: { id: true, name: true, email: true } } } },
      },
    });
    const ownerAccount = await prisma.user.findUniqueOrThrow({
      where: { id: workspace.ownerId ?? workspace.id },
      select: { id: true, name: true, email: true },
    });
    res.json({ items: [ownerAccount, ...workspace.members.map((row) => row.user)] });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const settings = await settingsOf(userId);
    const body = fields
      .partial({ stage: true, value: true, ownerId: true, notes: true, status: true, leadId: true })
      .parse(req.body);
    await checkLinks(userId, body);
    const deal = await prisma.deal.create({
      data: {
        userId,
        name: body.name,
        stage: body.stage ?? settings.pipelineStages[0]!,
        value: body.value ?? Math.round(settings.opportunityValue),
        ownerId: body.ownerId ?? null,
        notes: body.notes ?? '',
        leadId: body.leadId ?? null,
        status: body.status ?? 'OPEN',
        closedAt: body.status && body.status !== 'OPEN' ? new Date() : null,
      },
    });
    res.status(201).json(deal);
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const userId = req.userId!;
    const body = fields.partial().parse(req.body);
    const deal = await prisma.deal.findFirst({ where: { id, userId } });
    if (!deal) throw new HttpError(404, 'Deal not found');
    await checkLinks(userId, body);
    const closing = body.status !== undefined && body.status !== deal.status;
    const updated = await prisma.deal.update({
      where: { id },
      data: {
        ...body,
        ...(closing ? { closedAt: body.status === 'OPEN' ? null : new Date() } : {}),
      },
    });
    res.json(updated);
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.deal.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Deal not found');
    res.status(204).end();
  }),
);

export default router;
