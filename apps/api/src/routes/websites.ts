import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';

const router = Router();
const domainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => value.replace(/^https?:\/\//, '').replace(/[/:].*$/, ''))
  .refine((value) => /^([a-z0-9-]+\.)*[a-z0-9-]+$/.test(value), 'Enter a domain like example.com');

const snippet = (id: string) =>
  `<script async src="${env.API_PUBLIC_URL}/t/s.js" data-site="${id}"></script>`;

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const sites = await prisma.website.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { visits: true } } },
    });
    res.json({
      items: sites.map(({ _count, ...site }) => ({
        ...site,
        visits: _count.visits,
        snippet: snippet(site.id),
      })),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { domain } = z.object({ domain: domainSchema }).parse(req.body);
    const site = await prisma.website
      .create({ data: { userId: req.userId!, domain } })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new HttpError(409, 'This website is already added.');
        }
        throw error;
      });
    res.status(201).json({ ...site, visits: 0, snippet: snippet(site.id) });
  }),
);

/** L28: alert the workspace's Slack when a known lead visits this site. */
router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { slackAlerts } = z.object({ slackAlerts: z.boolean() }).strict().parse(req.body);
    const result = await prisma.website.updateMany({
      where: { id, userId: req.userId! },
      data: { slackAlerts },
    });
    if (!result.count) throw new HttpError(404, 'Website not found');
    res.json({ id, slackAlerts });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.website.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Website not found');
    res.status(204).end();
  }),
);

/** One row per visitor. A name shows only when the person came from a tracked email link. */
router.get(
  '/:id/visitors',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    if (!(await prisma.website.count({ where: { id, userId: req.userId! } }))) {
      throw new HttpError(404, 'Website not found');
    }
    const items = await prisma.$queryRaw`
      SELECT v."visitorId", count(*)::int AS visits, min(v."createdAt") AS "firstSeen",
        max(v."createdAt") AS "lastSeen",
        (array_agg(v."path" ORDER BY v."createdAt" DESC))[1] AS "lastPath",
        max(l."email") AS email, max(l."firstName") AS "firstName",
        max(l."lastName") AS "lastName", max(l."company") AS company
      FROM "Visit" v LEFT JOIN "Lead" l ON l."id" = v."leadId"
      WHERE v."websiteId" = ${id} GROUP BY 1 ORDER BY 4 DESC LIMIT 200`;
    res.json({ items });
  }),
);

export default router;
