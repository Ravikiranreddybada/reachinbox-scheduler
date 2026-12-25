import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { API_KEY_PREFIX, hashApiKey } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';

const router = Router();
const MAX_KEYS = 20;
const shown = {
  id: true,
  name: true,
  prefix: true,
  scope: true,
  lastUsedAt: true,
  createdAt: true,
} as const;

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const items = await prisma.apiKey.findMany({
      where: { userId: req.userId! },
      select: shown,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items });
  }),
);

/** The full key is in this answer only. The database keeps its hash. */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name, scope } = z
      .object({
        name: z.string().trim().min(1).max(80),
        scope: z.enum(['READ', 'WRITE', 'SEND']).default('READ'),
      })
      .parse(req.body);
    const userId = req.userId!;
    if ((await prisma.apiKey.count({ where: { userId } })) >= MAX_KEYS) {
      throw new HttpError(409, `You can keep up to ${MAX_KEYS} keys.`);
    }
    const key = `${API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const created = await prisma.apiKey.create({
      data: {
        userId,
        createdById: req.accountId!,
        name,
        scope,
        prefix: key.slice(0, 10),
        hash: hashApiKey(key),
      },
      select: shown,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ ...created, key });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.apiKey.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Key not found');
    res.status(204).end();
  }),
);

export default router;
