import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { assertStillAllowed } from '../lib/auth.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { accountSettings } from '../services/accountSettings.js';
import {
  checkHubspotToken,
  HubspotRefused,
  MAX_SYNC_LEADS,
  queueHubspotSync,
} from '../services/hubspot.js';

/** HubSpot with the workspace's own private app (E11). Writes need Admin. The token is never returned. */
const router = Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const [connection, counts, failed] = await Promise.all([
      prisma.hubspotConnection.findUnique({
        where: { userId },
        select: { portalId: true, syncInterested: true, connectedAt: true },
      }),
      prisma.hubspotSync.groupBy({ by: ['status'], where: { userId }, _count: true }),
      prisma.hubspotSync.findMany({
        where: { userId, status: 'FAILED' },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { id: true, error: true, updatedAt: true, lead: { select: { email: true } } },
      }),
    ]);
    const count = (status: string) => counts.find((row) => row.status === status)?._count ?? 0;
    res.json({
      connection,
      synced: { pending: count('PENDING'), done: count('DONE'), failed: count('FAILED') },
      failed,
    });
  }),
);

router.put(
  '/',
  asyncHandler(async (req, res) => {
    const { token } = z.object({ token: z.string().trim().min(20).max(500) }).parse(req.body);
    let portalId: number | null;
    try {
      portalId = await checkHubspotToken(token);
    } catch (error) {
      if (error instanceof HubspotRefused) {
        throw new HttpError(400, `HubSpot refused this token: ${error.message}`, 'HUBSPOT_TOKEN');
      }
      throw new HttpError(502, 'HubSpot did not answer. Try again in a minute.');
    }
    await assertStillAllowed(req);
    const userId = req.userId!;
    const stored = { token: encryptSecret(token), portalId, connectedAt: new Date() };
    const connection = await prisma.hubspotConnection.upsert({
      where: { userId },
      create: { userId, ...stored },
      update: stored,
      select: { portalId: true, syncInterested: true, connectedAt: true },
    });
    res.json({ connection });
  }),
);

router.patch(
  '/',
  asyncHandler(async (req, res) => {
    const { syncInterested } = z.object({ syncInterested: z.boolean() }).strict().parse(req.body);
    const result = await prisma.hubspotConnection.updateMany({
      where: { userId: req.userId! },
      data: { syncInterested },
    });
    if (!result.count) throw new HttpError(404, 'HubSpot is not connected.');
    res.json({ syncInterested });
  }),
);

router.delete(
  '/',
  asyncHandler(async (req, res) => {
    await prisma.hubspotConnection.deleteMany({ where: { userId: req.userId! } });
    res.status(204).end();
  }),
);

/** Sends the given leads, or every lead of an interested conversation. */
router.post(
  '/sync',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const { leadIds } = z
      .object({ leadIds: z.array(z.string().cuid()).min(1).max(MAX_SYNC_LEADS).optional() })
      .parse(req.body ?? {});
    if (!(await prisma.hubspotConnection.findUnique({ where: { userId }, select: { id: true } }))) {
      throw new HttpError(409, 'Connect HubSpot first.');
    }
    let ids = leadIds;
    if (!ids) {
      const { positiveTags } = accountSettings.parse(
        (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).settings,
      );
      const threads = await prisma.thread.findMany({
        where: {
          userId,
          leadId: { not: null },
          tag: { in: positiveTags, mode: 'insensitive' },
        },
        select: { leadId: true },
        distinct: ['leadId'],
        take: MAX_SYNC_LEADS,
      });
      ids = threads.map((thread) => thread.leadId!);
    }
    res.status(202).json({ queued: await queueHubspotSync(userId, ids) });
  }),
);

export default router;
