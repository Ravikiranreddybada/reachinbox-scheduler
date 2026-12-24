import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';

/**
 * Decisions the worker takes that do not change the email's status. Status
 * changes themselves are written by the `email_status_event` trigger, so no
 * code path can forget them.
 */
export type DecisionKind = 'held' | 'waiting' | 'quota' | 'pacing' | 'server_reply';

/**
 * Records one decision on an email's timeline. A wait that repeats with the
 * same message (a job deferred again and again) updates the last row instead of
 * adding a new one, so a long wait stays one line. Never fails the send.
 */
export async function recordEmailEvent(
  emailId: string,
  kind: DecisionKind,
  message: string,
  details: Prisma.InputJsonObject = {},
): Promise<void> {
  try {
    const last = await prisma.emailEvent.findFirst({
      where: { emailId },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      select: { id: true, kind: true, message: true },
    });
    if (last && last.kind === kind && last.message === message && kind !== 'server_reply') {
      await prisma.emailEvent.update({
        where: { id: last.id },
        data: { count: { increment: 1 }, lastAt: new Date(), details },
      });
      return;
    }
    await prisma.emailEvent.create({ data: { emailId, kind, message: message || null, details } });
  } catch (error) {
    logger.warn({ event: 'email_event.write_failed', emailId, kind, err: error });
  }
}

export async function emailTimeline(emailId: string) {
  return prisma.emailEvent.findMany({
    where: { emailId },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      kind: true,
      status: true,
      fromStatus: true,
      message: true,
      details: true,
      count: true,
      at: true,
      lastAt: true,
    },
  });
}
