import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { idParam, pageQuery, skipTake } from '../http/pagination.js';
import { sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { approveDraft, rejectDraft } from '../services/replyQueue.js';

/** The approval queue: AI answers wait here until a person approves, edits or rejects them. */
const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        ...pageQuery,
        status: z.enum(['open', 'PENDING', 'HANDOFF', 'APPROVED', 'REJECTED']).default('open'),
      })
      .parse(req.query);
    const where = {
      userId: req.userId!,
      status:
        query.status === 'open'
          ? { in: ['PENDING' as const, 'HANDOFF' as const] }
          : (query.status as 'PENDING'),
    };
    const [items, total] = await Promise.all([
      prisma.replyDraft.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(query),
        include: {
          thread: {
            select: {
              id: true,
              subject: true,
              contactEmail: true,
              contactName: true,
              preview: true,
              tag: true,
            },
          },
        },
      }),
      prisma.replyDraft.count({ where }),
    ]);
    res.json({ items, total, page: query.page, limit: query.limit });
  }),
);

/** Sends the answer, as written or with the person's edits. */
router.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { body } = z
      .object({ body: z.string().min(1).max(100_000).transform(sanitizeEmailHtml).optional() })
      .parse(req.body ?? {});
    res.status(202).json(await approveDraft(req.userId!, req.accountId!, id, body));
  }),
);

router.post(
  '/:id/reject',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    await rejectDraft(req.userId!, req.accountId!, id);
    res.status(204).end();
  }),
);

export default router;
