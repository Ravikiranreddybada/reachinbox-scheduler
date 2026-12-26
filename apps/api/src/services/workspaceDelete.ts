import { env } from '../config/env.js';
import { closeStreamsOf } from '../events/publisher.js';
import { HttpError } from '../http/errors.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { emailQueue, enqueueSearchSync } from '../queues/emailQueue.js';

const DELETE_TX_MS = 120_000;
const JOB_BATCH = 200;

/**
 * Deletes an extra workspace with everything in it. Every table hangs on the
 * workspace row, so the database removes the rest. The caller checks the owner.
 */
export async function deleteWorkspace(workspaceId: string): Promise<{ emails: number }> {
  const { waiting, all } = await prisma.$transaction(
    async (tx) => {
      // Holds back every new row of the workspace, such as the next step of a sequence.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${workspaceId} FOR UPDATE`;
      const inWorkspace = { userId: workspaceId };
      const all = await tx.email.findMany({ where: inWorkspace, select: { id: true } });
      // A cancelled row cannot be claimed, so no send can start from here on.
      const waiting = await tx.email.updateManyAndReturn({
        where: { ...inWorkspace, status: 'SCHEDULED' },
        data: { status: 'CANCELLED' },
        select: { id: true },
      });
      const sending = await tx.email.count({
        where: {
          ...inWorkspace,
          status: 'PROCESSING',
          processingStartedAt: { gt: new Date(Date.now() - env.PROCESSING_LEASE_MS) },
        },
      });
      if (sending) {
        throw new HttpError(
          409,
          'An email is on its way right now. Try again in a minute.',
          'WORKSPACE_SENDING',
        );
      }
      // The owner check again, so a personal workspace can never go this way.
      const gone = await tx.user.deleteMany({
        where: { id: workspaceId, ownerId: { not: null } },
      });
      if (!gone.count) throw new HttpError(404, 'Workspace not found');
      return { waiting: waiting.map((row) => row.id), all: all.map((row) => row.id) };
    },
    { timeout: DELETE_TX_MS, maxWait: 10_000 },
  );
  await tidy(workspaceId, waiting, all);
  return { emails: all.length };
}

/** The workspace is gone already, so a failure here is only logged: a job without a row does nothing. */
async function tidy(workspaceId: string, waiting: string[], all: string[]): Promise<void> {
  try {
    for (let start = 0; start < waiting.length; start += JOB_BATCH) {
      const batch = waiting.slice(start, start + JOB_BATCH);
      await Promise.allSettled(batch.map((id) => emailQueue.remove(id)));
    }
    await enqueueSearchSync(all);
    await closeStreamsOf(workspaceId);
  } catch (error) {
    logger.warn({ event: 'workspace.tidy_failed', workspaceId, err: error });
  }
}
