import { Prisma } from '@prisma/client';
import { prisma } from '../lib/infra.js';

export interface CampaignStats {
  leads: number;
  contacted: number;
  sent: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  opportunities: number;
}
const zero = (): CampaignStats => ({
  leads: 0,
  contacted: 0,
  sent: 0,
  opened: 0,
  clicked: 0,
  replied: 0,
  bounced: 0,
  opportunities: 0,
});

const counters = Prisma.sql`
  count(*) FILTER (WHERE e."status" = 'SENT')::int AS sent,
  count(DISTINCT e."recipient") FILTER (WHERE e."status" = 'SENT')::int AS contacted,
  count(e."openedAt")::int AS opened,
  count(e."clickedAt")::int AS clicked,
  count(e."bouncedAt")::int AS bounced`;

export async function campaignStats(ids: string[]): Promise<Map<string, CampaignStats>> {
  const result = new Map(ids.map((id) => [id, zero()]));
  if (!ids.length) return result;
  const list = Prisma.join(ids);
  const [emails, leads, quick] = await Promise.all([
    prisma.$queryRaw<Array<{ id: string } & CampaignStats>>`
      SELECT e."campaignId" AS id, ${counters}
      FROM "Email" e WHERE e."campaignId" IN (${list}) GROUP BY 1`,
    prisma.$queryRaw<Array<{ id: string; leads: number; replied: number; opportunities: number }>>`
      SELECT "campaignId" AS id, count(*)::int AS leads, count("repliedAt")::int AS replied,
        count(*) FILTER (WHERE "opportunity")::int AS opportunities
      FROM "CampaignLead" WHERE "campaignId" IN (${list}) GROUP BY 1`,
    prisma.$queryRaw<Array<{ id: string; leads: number; replied: number }>>`
      SELECT c."id" AS id, c."recipientCount"::int AS leads,
        (SELECT count(*) FROM "Email" e WHERE e."campaignId" = c."id" AND e."repliedAt" IS NOT NULL)::int AS replied
      FROM "Campaign" c WHERE c."id" IN (${list}) AND c."kind" = 'QUICK'`,
  ]);
  for (const row of [...emails, ...leads, ...quick]) {
    const { id, ...values } = row;
    result.set(id, { ...result.get(id)!, ...values });
  }
  return result;
}

export function variantStatsFor(campaignId: string) {
  return prisma.$queryRaw<
    Array<{ variantId: string; sent: number; opened: number; clicked: number; replied: number }>
  >`
    SELECT "variantId", count(*) FILTER (WHERE "status" = 'SENT')::int AS sent,
      count("openedAt")::int AS opened, count("clickedAt")::int AS clicked,
      count("repliedAt")::int AS replied
    FROM "Email" WHERE "campaignId" = ${campaignId} AND "variantId" IS NOT NULL GROUP BY 1`;
}

export interface OverviewFilter {
  userId: string;
  from: Date;
  to: Date;
  timezone: string;
  campaignId?: string;
}

/** Every number is counted from stored rows. Nothing is estimated. */
export async function overview({ userId, from, to, timezone, campaignId }: OverviewFilter) {
  const scope = Prisma.sql`e."userId" = ${userId} AND c."kind" IN ('QUICK', 'SEQUENCE')
    ${campaignId ? Prisma.sql`AND e."campaignId" = ${campaignId}` : Prisma.empty}`;
  const sentInRange = Prisma.sql`${scope} AND e."sentAt" >= ${from} AND e."sentAt" < ${to}`;
  const day = (column: Prisma.Sql) =>
    Prisma.sql`to_char(${column} AT TIME ZONE 'UTC' AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;
  const perDay = (column: Prisma.Sql) => prisma.$queryRaw<Array<{ day: string; count: number }>>`
    SELECT ${day(column)} AS day, count(*)::int AS count
    FROM "Email" e JOIN "Campaign" c ON c."id" = e."campaignId"
    WHERE ${scope} AND ${column} >= ${from} AND ${column} < ${to} GROUP BY 1`;

  const [totals, opportunities, bounces, sent, opened, clicked, replied, senders] =
    await Promise.all([
      prisma.$queryRaw<Array<Omit<CampaignStats, 'leads' | 'opportunities'>>>`
        SELECT ${counters}, count(e."repliedAt")::int AS replied
        FROM "Email" e JOIN "Campaign" c ON c."id" = e."campaignId" WHERE ${sentInRange}`,
      prisma.campaignLead.count({
        where: {
          opportunity: true,
          repliedAt: { gte: from, lt: to },
          campaign: { userId, ...(campaignId ? { id: campaignId } : {}) },
        },
      }),
      prisma.email.count({
        where: {
          userId,
          bouncedAt: { gte: from, lt: to },
          ...(campaignId ? { campaignId } : {}),
          campaign: { kind: { in: ['QUICK', 'SEQUENCE'] } },
        },
      }),
      perDay(Prisma.sql`e."sentAt"`),
      perDay(Prisma.sql`e."openedAt"`),
      perDay(Prisma.sql`e."clickedAt"`),
      perDay(Prisma.sql`e."repliedAt"`),
      prisma.$queryRaw<Array<{ id: string; email: string } & Partial<CampaignStats>>>`
        SELECT s."id", s."email", ${counters}, count(e."repliedAt")::int AS replied
        FROM "Email" e JOIN "Campaign" c ON c."id" = e."campaignId"
        JOIN "Sender" s ON s."id" = e."senderId"
        WHERE ${sentInRange} GROUP BY 1, 2 ORDER BY sent DESC LIMIT 100`,
    ]);
  const series = new Map<string, Record<string, number | string>>();
  for (const [name, rows] of Object.entries({ sent, opened, clicked, replied })) {
    for (const row of rows) {
      series.set(row.day, { ...series.get(row.day), day: row.day, [name]: row.count });
    }
  }
  return {
    totals: { ...(totals[0] ?? zero()), bounced: bounces, opportunities },
    series: [...series.values()].sort((a, b) => String(a.day).localeCompare(String(b.day))),
    senders,
  };
}

export interface Funnel {
  contacted: number;
  replied: number;
  positive: number;
  meeting: number;
  won: number;
}

/**
 * The outreach funnel, each step counted from stored rows in the range:
 * contacted and replied are people emailed in the range (and who answered),
 * positive are opportunities whose reply came in the range, meeting are
 * conversations started in the range whose tag is a meeting tag, and won are
 * deals closed as won in the range. Nothing is estimated or carried over.
 */
export async function funnel(
  { userId, from, to, campaignId }: Omit<OverviewFilter, 'timezone'>,
  meetingTags: string[],
): Promise<Funnel> {
  const tags = meetingTags.map((tag) => tag.toLowerCase());
  const [people, positive, meeting, won] = await Promise.all([
    prisma.$queryRaw<Array<{ contacted: number; replied: number }>>`
      SELECT count(DISTINCT lower(e."recipient")) FILTER (WHERE e."status" = 'SENT')::int AS contacted,
        count(DISTINCT lower(e."recipient")) FILTER (WHERE e."repliedAt" IS NOT NULL)::int AS replied
      FROM "Email" e JOIN "Campaign" c ON c."id" = e."campaignId"
      WHERE e."userId" = ${userId} AND c."kind" IN ('QUICK', 'SEQUENCE')
        AND e."sentAt" >= ${from} AND e."sentAt" < ${to}
        ${campaignId ? Prisma.sql`AND e."campaignId" = ${campaignId}` : Prisma.empty}`,
    prisma.campaignLead.count({
      where: {
        opportunity: true,
        repliedAt: { gte: from, lt: to },
        campaign: { userId, ...(campaignId ? { id: campaignId } : {}) },
      },
    }),
    tags.length
      ? prisma.$queryRaw<Array<{ count: number }>>`
          SELECT count(DISTINCT lower(t."contactEmail"))::int AS count FROM "Thread" t
          WHERE t."userId" = ${userId} AND lower(t."tag") IN (${Prisma.join(tags)})
            AND t."createdAt" >= ${from} AND t."createdAt" < ${to}
            ${campaignId ? Prisma.sql`AND t."campaignId" = ${campaignId}` : Prisma.empty}`
      : Promise.resolve([{ count: 0 }]),
    prisma.deal.count({
      where: {
        userId,
        status: 'WON',
        closedAt: { gte: from, lt: to },
        ...(campaignId ? { thread: { campaignId } } : {}),
      },
    }),
  ]);
  return {
    contacted: people[0]?.contacted ?? 0,
    replied: people[0]?.replied ?? 0,
    positive,
    meeting: meeting[0]?.count ?? 0,
    won,
  };
}

/** Per campaign, counted from emails sent in the range. */
export function campaignsInRange({
  userId,
  from,
  to,
  campaignId,
}: Omit<OverviewFilter, 'timezone'>) {
  return prisma.$queryRaw<
    Array<
      { id: string; name: string; status: string } & Omit<CampaignStats, 'leads' | 'opportunities'>
    >
  >`
    SELECT c."id", c."name", c."status"::text AS status, ${counters},
      count(e."repliedAt")::int AS replied
    FROM "Email" e JOIN "Campaign" c ON c."id" = e."campaignId"
    WHERE e."userId" = ${userId} AND c."kind" IN ('QUICK', 'SEQUENCE')
      AND e."sentAt" >= ${from} AND e."sentAt" < ${to}
      ${campaignId ? Prisma.sql`AND e."campaignId" = ${campaignId}` : Prisma.empty}
    GROUP BY 1, 2, 3 ORDER BY sent DESC LIMIT 1000`;
}
