import { Router } from 'express';
import { asyncHandler } from '../http/asyncHandler.js';
import { prisma } from '../lib/infra.js';

const router = Router();

/** Failed emails count for this long; older failures are history, not queue. */
const FAILED_DAYS = 7;

interface Counts {
  senderId: string;
  scheduled: number;
  waiting: number;
  sending: number;
  failed: number;
}

interface Oldest {
  senderId: string;
  id: string;
  recipient: string;
  subject: string;
  scheduledAt: Date;
  reason: string | null;
}

/**
 * The send queue per mailbox, read from PostgreSQL (the source of truth):
 * scheduled for later, due but waiting (pacing, quota, a paused campaign),
 * sending now, and failed in the last FAILED_DAYS days, plus the oldest
 * waiting email and the last reason the worker gave for it.
 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const now = new Date();
    const since = new Date(now.getTime() - FAILED_DAYS * 86_400_000);
    const [senders, counts, oldest] = await Promise.all([
      prisma.sender.findMany({
        where: { userId },
        select: { id: true, email: true, displayName: true, active: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.$queryRaw<Counts[]>`
        SELECT "senderId",
          count(*) FILTER (WHERE "status" = 'SCHEDULED' AND "scheduledAt" > ${now})::int AS "scheduled",
          count(*) FILTER (WHERE "status" = 'SCHEDULED' AND "scheduledAt" <= ${now})::int AS "waiting",
          count(*) FILTER (WHERE "status" = 'PROCESSING')::int AS "sending",
          count(*) FILTER (WHERE "status" = 'FAILED')::int AS "failed"
        FROM "Email"
        WHERE "userId" = ${userId} AND "deletedAt" IS NULL
          AND ("status" IN ('SCHEDULED', 'PROCESSING')
            OR ("status" = 'FAILED' AND "updatedAt" > ${since}))
        GROUP BY "senderId"`,
      prisma.$queryRaw<Oldest[]>`
        SELECT DISTINCT ON (e."senderId") e."senderId", e."id", e."recipient", e."subject",
          e."scheduledAt",
          (SELECT ev."message" FROM "EmailEvent" ev
            WHERE ev."emailId" = e."id" AND ev."kind" <> 'status'
            ORDER BY ev."lastAt" DESC LIMIT 1) AS "reason"
        FROM "Email" e
        WHERE e."userId" = ${userId} AND e."deletedAt" IS NULL
          AND e."status" = 'SCHEDULED' AND e."scheduledAt" <= ${now}
        ORDER BY e."senderId", e."scheduledAt" ASC`,
    ]);
    const bySender = new Map(counts.map((row) => [row.senderId, row]));
    const oldestBySender = new Map(oldest.map((row) => [row.senderId, row]));
    const mailboxes = senders.map((sender) => {
      const row = bySender.get(sender.id);
      const first = oldestBySender.get(sender.id);
      return {
        ...sender,
        scheduled: row?.scheduled ?? 0,
        waiting: row?.waiting ?? 0,
        sending: row?.sending ?? 0,
        failed: row?.failed ?? 0,
        oldestWaiting: first
          ? {
              id: first.id,
              recipient: first.recipient,
              subject: first.subject,
              scheduledAt: first.scheduledAt,
              reason: first.reason,
            }
          : null,
      };
    });
    const totals = { scheduled: 0, waiting: 0, sending: 0, failed: 0 };
    for (const row of mailboxes) {
      totals.scheduled += row.scheduled;
      totals.waiting += row.waiting;
      totals.sending += row.sending;
      totals.failed += row.failed;
    }
    res.json({ at: now, failedSinceDays: FAILED_DAYS, totals, mailboxes });
  }),
);

export default router;
