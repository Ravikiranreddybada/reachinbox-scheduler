import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { idList } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { csvLine } from '../domain/csv.js';
import { HttpError } from '../http/errors.js';
import { accountSettings } from '../services/accountSettings.js';
import { campaignsInRange, campaignStats, funnel, overview } from '../services/analytics.js';

const DAY_MS = 86_400_000;
const isZone = (value: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: value }));
  } catch {
    return false;
  }
};

const rangeQuery = z
  .object({
    from: z.coerce.date().default(() => new Date(Date.now() - 28 * DAY_MS)),
    to: z.coerce.date().default(() => new Date()),
    timezone: z.string().max(60).refine(isZone, 'Unknown time zone').default('UTC'),
    campaignId: z.string().cuid().optional(),
  })
  .refine((value) => value.from < value.to, 'The start must be before the end.')
  .refine((value) => +value.to - +value.from <= 370 * DAY_MS, 'Choose up to one year.');

const meetingTagsOf = async (userId: string) =>
  accountSettings.parse((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).settings)
    .meetingTags;

export const analyticsRoutes = Router();
analyticsRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = rangeQuery.parse(req.query);
    const userId = req.userId!;
    const [data, steps] = await Promise.all([
      overview({ userId, ...query }),
      funnel({ userId, ...query }, await meetingTagsOf(userId)),
    ]);
    res.json({ ...data, funnel: steps });
  }),
);

/** Every calendar day in the zone from `from` up to `to`, as YYYY-MM-DD. */
function daysBetween(from: Date, to: Date, timezone: string): string[] {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone });
  const days = new Set<string>();
  for (let time = +from; time < +to; time += 3_600_000) days.add(format.format(time));
  days.add(format.format(+to - 1));
  return [...days];
}

const EXPORTS = ['days', 'campaigns', 'accounts'] as const;
const NUMBERS = ['sent', 'contacted', 'opened', 'clicked', 'replied', 'bounced'] as const;

/** R17: the chosen dates as CSV, per day, per campaign or per email account. */
analyticsRoutes.get(
  '/export',
  asyncHandler(async (req, res) => {
    const query = rangeQuery.parse(req.query);
    const { kind } = z.object({ kind: z.enum(EXPORTS).default('days') }).parse(req.query);
    const userId = req.userId!;
    let body: string;
    if (kind === 'days') {
      const { series } = await overview({ userId, ...query });
      const byDay = new Map(series.map((row) => [String(row.day), row]));
      const names = ['sent', 'opened', 'clicked', 'replied'];
      body =
        csvLine(['day', ...names]) +
        daysBetween(query.from, query.to, query.timezone)
          .map((day) => csvLine([day, ...names.map((name) => byDay.get(day)?.[name] ?? 0)]))
          .join('');
    } else if (kind === 'campaigns') {
      const rows = await campaignsInRange({ userId, ...query });
      body =
        csvLine(['campaign', 'status', ...NUMBERS]) +
        rows
          .map((row) => csvLine([row.name, row.status, ...NUMBERS.map((key) => row[key])]))
          .join('');
    } else {
      const { senders } = await overview({ userId, ...query });
      body =
        csvLine(['account', ...NUMBERS]) +
        senders.map((row) => csvLine([row.email, ...NUMBERS.map((key) => row[key] ?? 0)])).join('');
    }
    const day = (date: Date) => date.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="analytics-${kind}-${day(query.from)}-${day(query.to)}.csv"`,
    );
    res.send(body);
  }),
);

/** R18: two to five campaigns side by side, all time, from stored rows. */
analyticsRoutes.get(
  '/compare',
  asyncHandler(async (req, res) => {
    const { ids } = z
      .object({
        ids: z
          .string()
          .transform((value) => [...new Set(value.split(',').filter(Boolean))])
          .pipe(
            z
              .array(z.string().cuid())
              .min(2, 'Choose at least two campaigns.')
              .max(5, 'Choose up to five campaigns.'),
          ),
      })
      .parse(req.query);
    const campaigns = await prisma.campaign.findMany({
      where: { id: { in: ids }, userId: req.userId!, kind: { in: ['QUICK', 'SEQUENCE'] } },
      select: { id: true, name: true, status: true, kind: true, launchedAt: true },
    });
    if (campaigns.length !== ids.length) throw new HttpError(404, 'Campaign not found');
    const stats = await campaignStats(ids);
    res.json({
      items: ids.map((id) => ({
        ...campaigns.find((item) => item.id === id)!,
        stats: stats.get(id)!,
      })),
    });
  }),
);

/** Setup progress for the home page, read from real rows. */
export const homeRoutes = Router();
homeRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const [accounts, leads, campaigns, launched, replies] = await Promise.all([
      // A mailbox row exists from the first quick send. Only one with a login is set up.
      prisma.sender.count({
        where: {
          userId,
          smtpUser: { not: null },
          OR: [{ smtpPassword: { not: null } }, { oauthRefreshToken: { not: null } }],
        },
      }),
      prisma.lead.count({ where: { userId } }),
      prisma.campaign.count({ where: { userId, kind: 'SEQUENCE' } }),
      prisma.campaign.count({
        where: { userId, kind: { in: ['SEQUENCE', 'QUICK'] }, launchedAt: { not: null } },
      }),
      prisma.message.count({ where: { userId } }),
    ]);
    res.json({ accounts, leads, campaigns, launched, replies });
  }),
);

export const notificationRoutes = Router();
notificationRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const where = { userId: req.userId! };
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.notification.count({ where: { ...where, readAt: null } }),
    ]);
    res.json({ items, unread });
  }),
);
notificationRoutes.post(
  '/read',
  asyncHandler(async (req, res) => {
    const { ids } = idList.partial().parse(req.body ?? {});
    const result = await prisma.notification.updateMany({
      where: { userId: req.userId!, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
    res.json({ read: result.count });
  }),
);
