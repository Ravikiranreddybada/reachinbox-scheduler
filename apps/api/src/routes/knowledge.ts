import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { searchKnowledge } from '../services/knowledge.js';

/** Pages and FAQs that AI replies may use, and that the reply editor inserts as snippets. */
const router = Router();
const MAX_ENTRIES = 500;
const entry = z.object({
  kind: z.enum(['PAGE', 'FAQ']).default('PAGE'),
  title: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(20_000),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { q, kind } = z
      .object({
        q: z.string().trim().max(500).optional(),
        kind: z.enum(['PAGE', 'FAQ']).optional(),
      })
      .parse(req.query);
    const userId = req.userId!;
    if (q) {
      const hits = await searchKnowledge(userId, q, 20);
      return res.json({ items: kind ? hits.filter((hit) => hit.kind === kind) : hits });
    }
    const items = await prisma.knowledgeEntry.findMany({
      where: { userId, ...(kind ? { kind } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: MAX_ENTRIES,
    });
    res.json({ items });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = entry.parse(req.body);
    const userId = req.userId!;
    if ((await prisma.knowledgeEntry.count({ where: { userId } })) >= MAX_ENTRIES) {
      throw new HttpError(409, `You can keep up to ${MAX_ENTRIES} entries.`);
    }
    res.status(201).json(await prisma.knowledgeEntry.create({ data: { ...body, userId } }));
  }),
);

/** Saves the facts a person kept from a website. A fact with the same title is replaced. */
router.post(
  '/bulk',
  asyncHandler(async (req, res) => {
    const { items } = z.object({ items: z.array(entry).min(1).max(50) }).parse(req.body);
    const userId = req.userId!;
    const titles = items.map((item) => item.title);
    await prisma.$transaction(async (tx) => {
      const kept = await tx.knowledgeEntry.count({ where: { userId, title: { notIn: titles } } });
      if (kept + items.length > MAX_ENTRIES) {
        throw new HttpError(409, `You can keep up to ${MAX_ENTRIES} entries.`);
      }
      await tx.knowledgeEntry.deleteMany({ where: { userId, title: { in: titles } } });
      await tx.knowledgeEntry.createMany({ data: items.map((item) => ({ ...item, userId })) });
    });
    res.status(201).json({ saved: items.length });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const data = entry.partial().parse(req.body);
    const result = await prisma.knowledgeEntry.updateMany({
      where: { id, userId: req.userId! },
      data,
    });
    if (!result.count) throw new HttpError(404, 'Entry not found');
    res.json({ id });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.knowledgeEntry.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Entry not found');
    res.status(204).end();
  }),
);

export default router;
