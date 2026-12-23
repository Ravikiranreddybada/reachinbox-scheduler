import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { assertPublicHost } from '../lib/safeHttp.js';
import { WEBHOOK_EVENTS, webhookQueue } from '../services/activity.js';

const router = Router();
const MAX_WEBHOOKS = 20;
const url = z
  .string()
  .url()
  .max(2000)
  .refine((value) => /^https?:$/.test(new URL(value).protocol), 'Use an http(s) URL.')
  .refine((value) => {
    try {
      assertPublicHost(new URL(value).hostname);
      return true;
    } catch {
      return false;
    }
  }, 'This host is not on the public internet.');
const schema = z.object({ url, events: z.array(z.enum(WEBHOOK_EVENTS)).min(1) });

const select = { id: true, url: true, events: true, active: true, createdAt: true } as const;

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const items = await prisma.webhook.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'desc' },
      select: { ...select, deliveries: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });
    res.json({
      events: WEBHOOK_EVENTS,
      items: items.map(({ deliveries, ...hook }) => ({
        ...hook,
        lastStatus: deliveries[0]?.status ?? null,
      })),
    });
  }),
);

/** The secret is shown once. It is stored encrypted. */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = schema.parse(req.body);
    if ((await prisma.webhook.count({ where: { userId: req.userId! } })) >= MAX_WEBHOOKS) {
      throw new HttpError(409, `You can keep up to ${MAX_WEBHOOKS} webhooks.`);
    }
    const secret = `whsec_${randomBytes(24).toString('base64url')}`;
    const hook = await prisma.webhook.create({
      data: { ...body, userId: req.userId!, secret: encryptSecret(secret) },
      select,
    });
    res.status(201).json({ ...hook, secret });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const data = schema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
    const result = await prisma.webhook.updateMany({ where: { id, userId: req.userId! }, data });
    if (!result.count) throw new HttpError(404, 'Webhook not found');
    res.json({ id });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.webhook.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Webhook not found');
    res.status(204).end();
  }),
);

router.get(
  '/:id/deliveries',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const items = await prisma.webhookDelivery.findMany({
      where: { webhookId: id, webhook: { userId: req.userId! } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ items });
  }),
);

router.post(
  '/:id/test',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const hook = await prisma.webhook.findFirst({ where: { id, userId: req.userId! } });
    if (!hook) throw new HttpError(404, 'Webhook not found');
    const payload = { event: 'test', createdAt: new Date().toISOString(), data: { test: true } };
    const delivery = await prisma.webhookDelivery.create({
      data: { webhookId: id, event: 'test', payload },
    });
    await webhookQueue.add(
      'post',
      { deliveryId: delivery.id },
      { jobId: delivery.id, attempts: 1 },
    );
    res.status(202).json({ deliveryId: delivery.id });
  }),
);

export default router;
