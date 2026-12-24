import { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { healthScore, type HealthScore, type MailCounts } from '../domain/healthScore.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { emailQueue, enqueueDeliveries } from '../queues/emailQueue.js';
import { emitWebhook, inBackground, notify } from './activity.js';

export type IncidentKind =
  'quarantined' | 'paused' | 'resumed' | 'connection_error' | 'connection_ok' | 'bounce_spike';

const DAY_MS = 86_400_000;
/** How long the gate waits before it looks at a paused mailbox again. See campaignGate. */
const PAUSED_RECHECK_MS = 10 * 60_000;

export async function recordIncident(
  senderId: string,
  userId: string,
  kind: IncidentKind,
  detail: string,
): Promise<void> {
  await prisma.senderIncident.create({
    data: { senderId, userId, kind, detail: detail.slice(0, 1_000) },
  });
}

/**
 * SupMail pauses a mailbox itself. Only the first caller wins (`active` is
 * compared and set in one statement), so parallel workers write one incident
 * and one notification. Waiting emails stay SCHEDULED: the gate holds them
 * with the reason until a person resumes the mailbox.
 */
export async function quarantine(senderId: string, reason: string): Promise<boolean> {
  const changed = await prisma.sender.updateMany({
    where: { id: senderId, active: true },
    data: { active: false, quarantinedAt: new Date(), quarantineReason: reason.slice(0, 500) },
  });
  if (!changed.count) return false;
  const sender = await prisma.sender.findUniqueOrThrow({
    where: { id: senderId },
    select: { userId: true, email: true },
  });
  await recordIncident(senderId, sender.userId, 'quarantined', reason);
  logger.warn({ event: 'sender.quarantined', senderId, reason });
  inBackground(
    Promise.all([
      notify(sender.userId, {
        type: 'sender.quarantined',
        title: `${sender.email} was paused`,
        body: `${reason} Check the mailbox, then resume it in Email Accounts.`,
        href: '/email-accounts',
      }),
      emitWebhook(sender.userId, 'sender.quarantined', {
        senderId,
        email: sender.email,
        reason,
      }),
    ]),
    'sender.quarantined_event',
  );
  return true;
}

/**
 * Counts one failed send attempt of a mailbox, retries included. A bad
 * recipient address is not the mailbox's fault, so bounces are left out here
 * and judged by `checkBounceSpike` instead.
 */
export async function noteSendFailure(senderId: string, message: string): Promise<void> {
  const row = await prisma.sender.update({
    where: { id: senderId },
    data: { failStreak: { increment: 1 } },
    select: { failStreak: true },
  });
  if (row.failStreak < env.QUARANTINE_FAILURES) return;
  await quarantine(
    senderId,
    `${row.failStreak} send attempts in a row failed. Last error: ${message.slice(0, 200)}`,
  );
}

/** A sent email ends a failure streak. The condition keeps this a no-op write most of the time. */
export async function noteSendSuccess(senderId: string): Promise<void> {
  await prisma.sender.updateMany({
    where: { id: senderId, failStreak: { gt: 0 } },
    data: { failStreak: 0 },
  });
}

/** Pauses the mailbox when too many of its emails of the last 24 hours bounced. */
export async function checkBounceSpike(senderId: string): Promise<void> {
  const since = new Date(Date.now() - DAY_MS);
  const [row] = await prisma.$queryRaw<Array<{ attempted: number; bounced: number }>>`
    SELECT count(*) FILTER (WHERE "status" IN ('SENT', 'FAILED'))::int AS attempted,
      count(*) FILTER (WHERE "bouncedAt" IS NOT NULL)::int AS bounced
    FROM "Email"
    WHERE "senderId" = ${senderId} AND COALESCE("sentAt", "updatedAt") > ${since}`;
  const attempted = row?.attempted ?? 0;
  const bounced = row?.bounced ?? 0;
  if (bounced < env.QUARANTINE_BOUNCES || !attempted) return;
  const percent = (bounced / attempted) * 100;
  if (percent <= env.QUARANTINE_BOUNCE_PERCENT) return;
  await quarantine(
    senderId,
    `${bounced} of its last ${attempted} emails bounced in 24 hours (${percent.toFixed(0)}%, the limit is ${env.QUARANTINE_BOUNCE_PERCENT}%).`,
  );
}

/**
 * Pauses or resumes mailboxes by hand. Resuming also clears SupMail's own
 * pause and the failure count, and sends at once the emails that only waited
 * for the mailbox, instead of at the next check.
 */
export async function setMailboxesActive(
  userId: string,
  ids: string[],
  active: boolean,
): Promise<string[]> {
  const rows = await prisma.sender.findMany({
    where: { userId, id: { in: ids }, active: !active },
    select: { id: true, quarantinedAt: true },
  });
  if (!rows.length) return [];
  const changing = rows.map((row) => row.id);
  await prisma.sender.updateMany({
    where: { id: { in: changing }, active: !active },
    data: active
      ? { active: true, quarantinedAt: null, quarantineReason: null, failStreak: 0 }
      : { active: false },
  });
  await prisma.senderIncident.createMany({
    data: rows.map((row) => ({
      senderId: row.id,
      userId,
      kind: active ? 'resumed' : 'paused',
      detail: active
        ? row.quarantinedAt
          ? 'Resumed by a person after SupMail paused it.'
          : 'Resumed by a person.'
        : 'Paused by a person.',
    })),
  });
  if (active) {
    const now = new Date();
    const waiting = await prisma.email.findMany({
      where: {
        senderId: { in: changing },
        status: 'SCHEDULED',
        scheduledAt: { lte: new Date(now.getTime() + PAUSED_RECHECK_MS) },
      },
      select: { id: true },
    });
    // A running job is locked and stays; it sees the active mailbox on its own.
    await Promise.allSettled(waiting.map((row) => emailQueue.remove(row.id)));
    await enqueueDeliveries(waiting.map((row) => ({ id: row.id, scheduledAt: now })));
  }
  return changing;
}

/** Measured counts of the last 30 days, per mailbox of a workspace. */
export async function mailCounts(
  userId: string,
  senderIds?: string[],
): Promise<Map<string, MailCounts>> {
  const since = new Date(Date.now() - 30 * DAY_MS);
  const people = Prisma.sql`c."kind" IN ('SEQUENCE', 'QUICK', 'REPLY')`;
  const rows = await prisma.$queryRaw<Array<MailCounts & { id: string }>>`
    SELECT e."senderId" AS id,
      count(*)::int AS attempted,
      count(*) FILTER (WHERE e."status" = 'SENT')::int AS sent,
      count(*) FILTER (WHERE e."bouncedAt" IS NOT NULL)::int AS bounced,
      count(*) FILTER (WHERE e."status" = 'FAILED' AND e."bouncedAt" IS NULL)::int AS failed,
      count(DISTINCT s."email")::int AS complaints,
      count(*) FILTER (WHERE e."status" = 'SENT' AND ${people})::int AS "sentToPeople",
      count(*) FILTER (WHERE e."status" = 'SENT' AND e."repliedAt" IS NOT NULL AND ${people})::int
        AS replied
    FROM "Email" e
    JOIN "Campaign" c ON c."id" = e."campaignId"
    LEFT JOIN "Suppression" s ON s."userId" = e."userId" AND s."email" = e."recipient"
      AND s."reason" = 'COMPLAINT' AND e."sentAt" IS NOT NULL AND s."createdAt" >= e."sentAt"
    WHERE e."userId" = ${userId} AND e."status" IN ('SENT', 'FAILED')
      AND COALESCE(e."sentAt", e."updatedAt") > ${since}
      ${senderIds ? Prisma.sql`AND e."senderId" IN (${Prisma.join(senderIds)})` : Prisma.empty}
    GROUP BY 1`;
  return new Map(rows.map(({ id, ...row }) => [id, row]));
}

export const NO_MAIL: MailCounts = {
  attempted: 0,
  sent: 0,
  bounced: 0,
  failed: 0,
  complaints: 0,
  sentToPeople: 0,
  replied: 0,
};

export function sumCounts(rows: MailCounts[]): MailCounts {
  return rows.reduce<MailCounts>(
    (sum, row) => ({
      attempted: sum.attempted + row.attempted,
      sent: sum.sent + row.sent,
      bounced: sum.bounced + row.bounced,
      failed: sum.failed + row.failed,
      complaints: sum.complaints + row.complaints,
      sentToPeople: sum.sentToPeople + row.sentToPeople,
      replied: sum.replied + row.replied,
    }),
    NO_MAIL,
  );
}

export function mailboxScore(
  counts: MailCounts | undefined,
  sender: { imapHost: string | null; imapError: string | null },
): HealthScore {
  // A mailbox that does not read replies at all is not marked as failing to read them.
  return healthScore(counts ?? NO_MAIL, sender.imapHost ? sender.imapError : null);
}
