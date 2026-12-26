import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/infra.js';
import { webhookQueue } from './activity.js';

/** Time between saving a new delivery and queueing it. Until then its job cannot be found. */
const QUEUEING_MS = 60_000;
const REPLAY_TX_MS = 60_000;

const select = {
  id: true,
  event: true,
  payload: true,
  status: true,
  replayOfId: true,
  createdAt: true,
  deliveredAt: true,
} as const;
type Row = Prisma.WebhookDeliveryGetPayload<{ select: typeof select }>;

export interface ReplayResult {
  /** Sent now: new copies, and deliveries that were waiting for their next try. */
  sent: string[];
  /** Already on their way, so nothing was added. */
  underway: string[];
}

/** One event: the first delivery of it and every replay of that one. */
const rootOf = (row: { id: string; replayOfId: string | null }) => row.replayOfId ?? row.id;

type Progress = 'none' | 'started' | 'underway';

/** Finds the job of a delivery. One that waits for its next try is started now. */
async function hurry(row: Row): Promise<Progress> {
  const job = await webhookQueue.getJob(row.id);
  const state = job ? await job.getState() : 'unknown';
  if (job && state === 'delayed') {
    // It fails only when the worker took the job in the same moment.
    return job.promote().then(
      () => 'started' as const,
      () => 'underway' as const,
    );
  }
  if (['waiting', 'active', 'prioritized', 'waiting-children'].includes(state)) return 'underway';
  const fresh = row.status === 'PENDING' && Date.now() - row.createdAt.getTime() < QUEUEING_MS;
  return fresh ? 'underway' : 'none';
}

/** True when the event arrived after its last failure, by a replay or by a later try. */
function arrivedSince(family: Row[]): boolean {
  const failures = family.filter((row) => row.status === 'FAILED');
  const last = Math.max(...failures.map((row) => row.createdAt.getTime()));
  return family.some(
    (row) => row.status === 'DELIVERED' && (row.deliveredAt ?? row.createdAt).getTime() >= last,
  );
}

/**
 * Sends stored deliveries again (#54). A delivery that still has tries left is
 * moved forward instead of copied, so one event never leaves twice. Otherwise a
 * new delivery is made, and the original log stays as it was.
 *
 * The lock on the webhook makes two presses run one after the other. New events
 * can still be stored meanwhile.
 */
export async function replayDeliveries(
  webhookId: string,
  picked: Array<{ id: string; replayOfId: string | null }>,
  { skipArrived }: { skipArrived: boolean },
): Promise<ReplayResult> {
  const roots = [...new Set(picked.map(rootOf))];
  const result = await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Webhook" WHERE "id" = ${webhookId} FOR NO KEY UPDATE`;
      const rows = await tx.webhookDelivery.findMany({
        where: { webhookId, OR: [{ id: { in: roots } }, { replayOfId: { in: roots } }] },
        orderBy: { createdAt: 'asc' },
        select,
      });
      const familyOf = (root: string) => rows.filter((row) => rootOf(row) === root);
      const started: string[] = [];
      const underway: string[] = [];
      const created: string[] = [];
      for (const root of roots) {
        const family = familyOf(root);
        if (!family.length || (skipArrived && arrivedSince(family))) continue;
        const moving = await firstMoving(family);
        if (moving) {
          (moving.progress === 'started' ? started : underway).push(moving.id);
          continue;
        }
        // A try can arrive after the first read. It saves its result before its job ends,
        // so with no job left a second read is sure to show it.
        const arrived = await tx.webhookDelivery.findFirst({
          where: {
            id: { in: family.filter((row) => row.status !== 'DELIVERED').map((row) => row.id) },
            status: 'DELIVERED',
          },
          select: { id: true },
        });
        if (arrived) {
          underway.push(arrived.id);
          continue;
        }
        // The first delivery can be gone from the log. Its copies carry the same event.
        const source = family.find((row) => row.id === root) ?? family[0]!;
        const copy = await tx.webhookDelivery.create({
          data: {
            webhookId,
            event: source.event,
            replayOfId: root,
            payload: { ...(source.payload as object), replayOf: root },
          },
          select: { id: true },
        });
        created.push(copy.id);
      }
      return { started, underway, created };
    },
    { timeout: REPLAY_TX_MS, maxWait: 10_000 },
  );
  await webhookQueue.addBulk(
    result.created.map((id) => ({
      name: 'post' as const,
      data: { deliveryId: id },
      opts: { jobId: id },
    })),
  );
  return { sent: [...result.started, ...result.created], underway: result.underway };
}

async function firstMoving(family: Row[]): Promise<{ id: string; progress: Progress } | null> {
  for (const row of family) {
    const progress = await hurry(row);
    if (progress !== 'none') return { id: row.id, progress };
  }
  return null;
}
