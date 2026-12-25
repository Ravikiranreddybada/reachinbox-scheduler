import { Queue, UnrecoverableError, Worker } from 'bullmq';
import { createHmac } from 'node:crypto';
import { decryptSecret } from '../lib/crypto.js';
import { prisma, redis } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { postJson } from '../lib/safeHttp.js';
import { pushToWorkspace } from './push.js';

export const WEBHOOK_EVENTS = [
  'email.sent',
  'email.opened',
  'email.clicked',
  'email.bounced',
  'reply.received',
  'lead.interested',
  'lead.unsubscribed',
  'campaign.completed',
  'campaign.paused',
  'sender.quarantined',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOK_QUEUE = 'webhook-delivery';
export const webhookQueue = new Queue<{ deliveryId: string }, void, 'post'>(WEBHOOK_QUEUE, {
  connection: redis,
  defaultJobOptions: {
    attempts: 6,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: { age: 24 * 3600, count: 1_000 },
    removeOnFail: { age: 7 * 24 * 3600, count: 5_000 },
  },
});

/** Stores the event for each subscribed webhook and queues the call. */
export async function emitWebhook(
  userId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
): Promise<void> {
  const hooks = await prisma.webhook.findMany({
    where: { userId, active: true, events: { has: event } },
    select: { id: true },
  });
  for (const hook of hooks) {
    const delivery = await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event,
        payload: { event, createdAt: new Date().toISOString(), data } as object,
      },
    });
    await webhookQueue.add('post', { deliveryId: delivery.id }, { jobId: delivery.id });
  }
}

/** Side effects must never fail a send, so callers do not await these. */
export function inBackground(task: Promise<unknown>, name: string): void {
  task.catch((error) => logger.warn({ event: `${name}.failed`, err: error }));
}

export async function notify(
  userId: string,
  data: { type: string; title: string; body?: string; href?: string },
): Promise<void> {
  await prisma.notification.create({ data: { userId, ...data } });
  inBackground(pushToWorkspace(userId, data), 'push');
}

export async function deliverWebhook(deliveryId: string): Promise<void> {
  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { webhook: true },
  });
  if (!delivery || delivery.status === 'DELIVERED' || !delivery.webhook.active) return;
  const body = JSON.stringify({ id: delivery.id, ...(delivery.payload as object) });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', decryptSecret(delivery.webhook.secret))
    .update(`${timestamp}.${body}`)
    .digest('hex');
  let responseCode: number | null = null;
  let failure: string | null = null;
  try {
    responseCode = await postJson(delivery.webhook.url, body, {
      'X-Webhook-Event': delivery.event,
      'X-Webhook-Signature': `t=${timestamp},v1=${signature}`,
    });
    if (responseCode < 200 || responseCode >= 300) failure = `The server answered ${responseCode}.`;
  } catch (error) {
    failure = error instanceof Error ? error.message.slice(0, 300) : 'Request failed.';
  }
  await prisma.webhookDelivery.update({
    where: { id: delivery.id },
    data: {
      attempts: { increment: 1 },
      responseCode,
      error: failure,
      status: failure ? 'FAILED' : 'DELIVERED',
      deliveredAt: failure ? null : new Date(),
    },
  });
  // 410 Gone means the receiver wants no more calls.
  if (responseCode === 410) throw new UnrecoverableError('Receiver answered 410 Gone.');
  if (failure) throw new Error(failure);
}

export function createWebhookWorker() {
  const worker = new Worker<{ deliveryId: string }, void, 'post'>(
    WEBHOOK_QUEUE,
    (job) => deliverWebhook(job.data.deliveryId),
    { connection: redis, autorun: false, concurrency: 5 },
  );
  worker.on('error', (error) => logger.error({ event: 'webhook_worker.error', err: error }));
  return worker;
}
