import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam, pageQuery, skipTake } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import {
  columnName,
  fillColumn,
  FIRST_LINE,
  reviewValues,
  runColumn,
} from '../services/aiColumns.js';

const router = Router();
const columnBody = z.object({
  name: columnName,
  prompt: z.string().trim().min(10).max(2000),
  useResearch: z.boolean().default(true),
});

/** Columns with how many values wait for review, are approved, or failed. */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const columns = await prisma.aiColumn.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'asc' },
    });
    const counts = await prisma.leadAiValue.groupBy({
      by: ['columnId', 'status'],
      where: { columnId: { in: columns.map((column) => column.id) } },
      _count: { _all: true },
    });
    res.json({
      items: columns.map((column) => ({
        ...column,
        counts: Object.fromEntries(
          counts
            .filter((row) => row.columnId === column.id)
            .map((row) => [row.status, row._count._all]),
        ),
      })),
      preset: FIRST_LINE,
      maxLeads: env.AI_COLUMN_MAX_LEADS,
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = columnBody.parse(req.body);
    const taken = await prisma.aiColumn.count({ where: { userId: req.userId!, name: body.name } });
    if (taken) throw new HttpError(409, `A column named ${body.name} exists already.`);
    res.status(201).json(await prisma.aiColumn.create({ data: { ...body, userId: req.userId! } }));
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = columnBody.omit({ name: true }).partial().parse(req.body);
    const done = await prisma.aiColumn.updateMany({
      where: { id, userId: req.userId! },
      data: body,
    });
    if (!done.count) throw new HttpError(404, 'AI column not found');
    res.json({ id });
  }),
);

/** Removes the column and its drafts. Values already approved stay in the leads. */
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const done = await prisma.aiColumn.deleteMany({ where: { id, userId: req.userId! } });
    if (!done.count) throw new HttpError(404, 'AI column not found');
    res.json({ id });
  }),
);

router.post(
  '/:id/run',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { leadIds } = z
      .object({ leadIds: z.array(z.string().cuid()).min(1).max(5000) })
      .parse(req.body);
    res.status(202).json(await runColumn(req.userId!, id, leadIds));
  }),
);

/** Fills the column for every lead, or for one list, that has no value yet. */
router.post(
  '/:id/fill',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { listId } = z.object({ listId: z.string().cuid().optional() }).parse(req.body ?? {});
    res.status(202).json(await fillColumn(req.userId!, id, { listId }));
  }),
);

router.get(
  '/:id/values',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const query = z
      .object({
        status: z.enum(['PENDING', 'DRAFT', 'APPROVED', 'REJECTED', 'FAILED']).optional(),
        ...pageQuery,
      })
      .parse(req.query);
    const owned = await prisma.aiColumn.count({ where: { id, userId: req.userId! } });
    if (!owned) throw new HttpError(404, 'Column not found');
    const where = {
      columnId: id,
      column: { userId: req.userId! },
      ...(query.status ? { status: query.status } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.leadAiValue.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        ...skipTake(query),
        include: {
          lead: {
            select: { id: true, email: true, firstName: true, lastName: true, company: true },
          },
        },
      }),
      prisma.leadAiValue.count({ where }),
    ]);
    res.json({ items, total, page: query.page, limit: query.limit });
  }),
);

/** A person may change a draft before approving it. */
router.patch(
  '/values/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { value } = z.object({ value: z.string().trim().min(1).max(1000) }).parse(req.body);
    const done = await prisma.leadAiValue.updateMany({
      where: { id, column: { userId: req.userId! }, status: { in: ['DRAFT', 'REJECTED'] } },
      data: { value, status: 'DRAFT' },
    });
    if (!done.count) throw new HttpError(404, 'Draft not found');
    res.json({ id });
  }),
);

router.post(
  '/values/review',
  asyncHandler(async (req, res) => {
    const { ids, action } = z
      .object({
        ids: z.array(z.string().cuid()).min(1).max(1000),
        action: z.enum(['approve', 'reject']),
      })
      .parse(req.body);
    res.json(await reviewValues(req.userId!, ids, action));
  }),
);

export default router;
