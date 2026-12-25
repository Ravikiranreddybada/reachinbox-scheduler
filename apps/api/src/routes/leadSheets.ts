import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import {
  checkRefreshHours,
  refreshNow,
  scheduleRefresh,
  sheetLink,
} from '../services/leadSheets.js';

const router = Router();
const refreshHours = z.number().int().min(1).max(720).nullable().default(null);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const items = await prisma.leadSheet.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'desc' },
      include: { list: { select: { id: true, name: true } } },
    });
    res.json({ items, minRefreshHours: env.SHEET_REFRESH_MIN_HOURS });
  }),
);

/** Connects a shared sheet to a list and reads it once now. */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        url: z.string().trim().url().max(2000),
        listId: z.string().cuid().nullable().default(null),
        refreshHours,
      })
      .parse(req.body);
    const link = sheetLink(body.url);
    const hours = checkRefreshHours(body.refreshHours);
    if (
      body.listId &&
      !(await prisma.leadList.count({ where: { id: body.listId, userId: req.userId! } }))
    ) {
      throw new HttpError(404, 'Lead list not found');
    }
    const sheet = await prisma.leadSheet.create({
      data: {
        userId: req.userId!,
        listId: body.listId,
        url: body.url,
        sheetId: link.sheetId,
        gid: link.gid,
        refreshHours: hours,
      },
    });
    await refreshNow(sheet.id);
    if (hours) await scheduleRefresh(sheet);
    res.status(201).json(sheet);
  }),
);

/** Changes the interval. A new due time makes the old timed job stale. */
router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = z
      .object({ refreshHours, listId: z.string().cuid().nullable().optional() })
      .parse(req.body);
    const hours = checkRefreshHours(body.refreshHours);
    const sheet = await prisma.leadSheet.findFirst({ where: { id, userId: req.userId! } });
    if (!sheet) throw new HttpError(404, 'Sheet not found');
    const updated = await prisma.leadSheet.update({
      where: { id },
      data: { refreshHours: hours, ...(body.listId !== undefined ? { listId: body.listId } : {}) },
    });
    await scheduleRefresh(updated);
    res.json({ id });
  }),
);

router.post(
  '/:id/refresh',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    if (!(await prisma.leadSheet.count({ where: { id, userId: req.userId! } }))) {
      throw new HttpError(404, 'Sheet not found');
    }
    await refreshNow(id);
    res.status(202).json({ id });
  }),
);

/** Stops the link. Leads it brought in stay. */
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const done = await prisma.leadSheet.deleteMany({ where: { id, userId: req.userId! } });
    if (!done.count) throw new HttpError(404, 'Sheet not found');
    res.json({ id });
  }),
);

export default router;
