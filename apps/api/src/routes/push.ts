import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { prisma } from '../lib/infra.js';
import { pushEnabled } from '../services/push.js';

/** Web push for this browser in the active workspace (I32). Each person turns it on for themselves. */
const router = Router();

const endpoint = z
  .string()
  .url()
  .max(1000)
  .refine((value) => value.startsWith('https://'), 'A push endpoint is an https:// address.');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z.object({ endpoint: endpoint.optional() }).parse(req.query);
    const subscribed = query.endpoint
      ? Boolean(
          await prisma.pushSubscription.findFirst({
            where: {
              endpoint: query.endpoint,
              workspaceId: req.userId!,
              accountId: req.accountId!,
            },
            select: { id: true },
          }),
        )
      : false;
    res.json({
      enabled: pushEnabled(),
      publicKey: pushEnabled() ? env.VAPID_PUBLIC_KEY : null,
      subscribed,
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    if (!pushEnabled())
      throw new HttpError(409, 'Push notifications are not set up on this server.');
    const body = z
      .object({
        endpoint,
        keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
      })
      .parse(req.body);
    const workspaceId = req.userId!;
    const data = { accountId: req.accountId!, p256dh: body.keys.p256dh, auth: body.keys.auth };
    await prisma.pushSubscription.upsert({
      where: { endpoint_workspaceId: { endpoint: body.endpoint, workspaceId } },
      create: { ...data, endpoint: body.endpoint, workspaceId },
      update: data,
    });
    res.status(201).json({ subscribed: true });
  }),
);

router.delete(
  '/',
  asyncHandler(async (req, res) => {
    const body = z.object({ endpoint }).parse(req.body ?? {});
    await prisma.pushSubscription.deleteMany({
      where: { endpoint: body.endpoint, workspaceId: req.userId!, accountId: req.accountId! },
    });
    res.status(204).end();
  }),
);

export default router;
