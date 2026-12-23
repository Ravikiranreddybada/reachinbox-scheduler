import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/infra.js';

export interface DailyCharge {
  /** For example `campaign:<id>` or `sender:<id>`. */
  scope: string;
  day: string;
  limit: number;
}

/**
 * Charges one email to every daily scope, or to none. PostgreSQL holds the
 * counters, so they survive a Redis wipe. An advisory lock per scope and day
 * serialises concurrent workers; sorted order prevents a deadlock.
 * Charging the same email twice is free. A charge from an earlier day moves.
 * Returns the full scope, or null when the email may go.
 */
export async function chargeDaily(emailId: string, charges: DailyCharge[]): Promise<string | null> {
  if (!charges.length) return null;
  const ordered = [...charges].sort((a, b) => a.scope.localeCompare(b.scope));
  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    for (const { scope, day } of ordered) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${scope}|${day}`}, 0))`;
    }
    for (const { scope, day, limit } of ordered) {
      const used = await tx.dailySend.count({ where: { scope, day, emailId: { not: emailId } } });
      if (used >= limit) return scope;
    }
    await tx.dailySend.deleteMany({ where: { emailId } });
    await tx.dailySend.createMany({
      data: ordered.map(({ scope, day }) => ({ scope, day, emailId })),
    });
    return null;
  });
}

/** Gives the charge back for emails that were not sent. */
export async function releaseDaily(emailIds: string[]): Promise<void> {
  if (emailIds.length) await prisma.dailySend.deleteMany({ where: { emailId: { in: emailIds } } });
}
