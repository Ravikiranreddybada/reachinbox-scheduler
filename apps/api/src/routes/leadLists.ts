import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idList, idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { addToList } from '../services/leads.js';

const router = Router();
const nameSchema = z.object({ name: z.string().trim().min(1).max(120) });

const duplicateName = (error: unknown): never => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new HttpError(409, 'A list with this name already exists.');
  }
  throw error;
};

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const lists = await prisma.leadList.findMany({
      where: { userId: req.userId! },
      orderBy: { updatedAt: 'desc' },
      include: { _count: { select: { members: true } } },
    });
    res.json({ items: lists.map(({ _count, ...list }) => ({ ...list, leads: _count.members })) });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name } = nameSchema.parse(req.body);
    const list = await prisma.leadList
      .create({ data: { userId: req.userId!, name } })
      .catch(duplicateName);
    res.status(201).json({ ...list, leads: 0 });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { name } = nameSchema.parse(req.body);
    const result = await prisma.leadList
      .updateMany({ where: { id, userId: req.userId! }, data: { name } })
      .catch(duplicateName);
    if (!result.count) throw new HttpError(404, 'Lead list not found');
    res.json({ id, name });
  }),
);

/** Deletes the list only. The leads stay. */
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.leadList.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Lead list not found');
    res.status(204).end();
  }),
);

router.post(
  '/:id/leads',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { ids } = idList.parse(req.body);
    res.json({ added: await addToList(req.userId!, id, ids) });
  }),
);

router.post(
  '/:id/leads/remove',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { ids } = idList.parse(req.body);
    const result = await prisma.leadListMember.deleteMany({
      where: { listId: id, leadId: { in: ids }, list: { userId: req.userId! } },
    });
    res.json({ removed: result.count });
  }),
);

export default router;
