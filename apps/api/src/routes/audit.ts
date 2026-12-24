import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { pageQuery, skipTake } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { atLeast, ROLE_DENIED } from '../lib/roles.js';

/** The audit log of the active workspace, newest first. Owner and admins only. */
const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    if (!atLeast(req.role!, 'ADMIN')) throw new HttpError(403, ROLE_DENIED, 'ROLE_FORBIDDEN');
    const query = z
      .object({ ...pageQuery, action: z.string().trim().max(60).optional() })
      .parse(req.query);
    const where = {
      workspaceId: req.userId!,
      ...(query.action ? { action: { startsWith: query.action } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(query),
        include: { actor: { select: { id: true, name: true, email: true } } },
      }),
      prisma.auditLog.count({ where }),
    ]);
    res.json({
      total,
      items: items.map((row) => ({
        id: row.id,
        action: row.action,
        targetId: row.targetId,
        details: row.details,
        viaApiKey: row.viaApiKey,
        createdAt: row.createdAt,
        actor: row.actor,
      })),
    });
  }),
);

export default router;
