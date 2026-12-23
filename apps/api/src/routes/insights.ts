import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { idList } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { overview } from '../services/analytics.js';

const DAY_MS = 86_400_000;
const isZone = (value: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: value }));
  } catch {
    return false;
  }
};

export const analyticsRoutes = Router();
analyticsRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        from: z.coerce.date().default(() => new Date(Date.now() - 28 * DAY_MS)),
        to: z.coerce.date().default(() => new Date()),
        timezone: z.string().max(60).refine(isZone, 'Unknown time zone').default('UTC'),
        campaignId: z.string().cuid().optional(),
      })
      .refine((value) => value.from < value.to, 'The start must be before the end.')
      .refine((value) => +value.to - +value.from <= 370 * DAY_MS, 'Choose up to one year.')
      .parse(req.query);
    res.json(await overview({ userId: req.userId!, ...query }));
  }),
);

/** Setup progress for the home page, read from real rows. */
export const homeRoutes = Router();
homeRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const [accounts, leads, campaigns, launched, replies] = await Promise.all([
      prisma.sender.count({ where: { userId } }),
      prisma.lead.count({ where: { userId } }),
      prisma.campaign.count({ where: { userId, kind: 'SEQUENCE' } }),
      prisma.campaign.count({
        where: { userId, kind: { in: ['SEQUENCE', 'QUICK'] }, launchedAt: { not: null } },
      }),
      prisma.message.count({ where: { userId } }),
    ]);
    res.json({ accounts, leads, campaigns, launched, replies });
  }),
);

export const notificationRoutes = Router();
notificationRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const where = { userId: req.userId! };
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    res.json({ items, unread });
  }),
);
notificationRoutes.post(
  '/read',
  asyncHandler(async (req, res) => {
    const { ids } = idList.partial().parse(req.body ?? {});
    const result = await prisma.notification.updateMany({
      where: { userId: req.userId!, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
    res.json({ read: result.count });
  }),
);
