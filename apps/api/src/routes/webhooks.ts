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
    const owned = await prisma.webhook.count({ where: { id, userId: req.userId! } });
    if (!owned) throw new HttpError(404, 'Webhook not found');
    const items = await prisma.webhookDelivery.findMany({
      where: { webhookId: id, webhook: { userId: req.userId! } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ items });
  }),
);

const MAX_REPLAY = 500;

/** #54: sends stored deliveries again as new deliveries, so the original log stays as it was. */
async function replay(
  webhookId: string,
  deliveries: Array<{ id: string; event: string; payload: unknown }>,
) {
  const created = [];
  for (const delivery of deliveries) {
    const payload = delivery.payload as Record<string, unknown>;
    const row = await prisma.webhookDelivery.create({
      data: {
        webhookId,
        event: delivery.event,
        replayOfId: delivery.id,
        payload: { ...payload, replayOf: delivery.id } as object,
      },
      select: { id: true },
    });
    await webhookQueue.add('post', { deliveryId: row.id }, { jobId: row.id });
    created.push(row.id);
  }
  return created;
}

router.post(
  '/:id/deliveries/:deliveryId/replay',
  asyncHandler(async (req, res) => {
    const { id, deliveryId } = z
      .object({ id: z.string().cuid(), deliveryId: z.string().cuid() })
      .parse(req.params);
    const delivery = await prisma.webhookDelivery.findFirst({
      where: { id: deliveryId, webhookId: id, webhook: { userId: req.userId!, active: true } },
      select: { id: true, event: true, payload: true },
    });
    if (!delivery) throw new HttpError(404, 'Delivery not found');
    const [replayId] = await replay(id, [delivery]);
    res.status(202).json({ deliveryId: replayId });
  }),
);

/** Replays every failed delivery since `since` (default: the last 24 hours), oldest first. */
router.post(
  '/:id/replay',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { since } = z
      .object({ since: z.coerce.date().default(() => new Date(Date.now() - 24 * 3_600_000)) })
      .parse(req.body ?? {});
    const hook = await prisma.webhook.findFirst({ where: { id, userId: req.userId! } });
    if (!hook) throw new HttpError(404, 'Webhook not found');
    if (!hook.active) throw new HttpError(409, 'Turn the webhook on before replaying.');
    const failed = await prisma.webhookDelivery.findMany({
      where: { webhookId: id, status: 'FAILED', createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      take: MAX_REPLAY + 1,
      select: { id: true, event: true, payload: true },
    });
    if (failed.length > MAX_REPLAY) {
      throw new HttpError(413, `More than ${MAX_REPLAY} failed deliveries. Choose a later start.`);
    }
    // A failed delivery already replayed and delivered is not sent a third time.
    const done = new Set(
      (
        await prisma.webhookDelivery.findMany({
          where: { replayOfId: { in: failed.map((row) => row.id) }, status: 'DELIVERED' },
          select: { replayOfId: true },
        })
      ).map((row) => row.replayOfId),
    );
    const ids = await replay(
      id,
      failed.filter((row) => !done.has(row.id)),
    );
    res.status(202).json({ replayed: ids.length });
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
