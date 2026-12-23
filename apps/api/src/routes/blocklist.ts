import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { suppressRecipient } from '../services/suppressions.js';

/** People and domains that never get an email from this workspace. */
const router = Router();
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const where = { userId: req.userId! };
    const [domains, emails] = await Promise.all([
      prisma.blockedDomain.findMany({ where, orderBy: { createdAt: 'desc' }, take: 1000 }),
      prisma.suppression.findMany({ where, orderBy: { createdAt: 'desc' }, take: 1000 }),
    ]);
    const items = [
      ...domains.map((row) => ({
        id: row.id,
        value: row.domain,
        type: 'domain' as const,
        reason: 'MANUAL' as const,
        createdAt: row.createdAt,
      })),
      ...emails.map((row) => ({
        id: row.id,
        value: row.email,
        type: 'email' as const,
        reason: row.reason,
        createdAt: row.createdAt,
      })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    res.json({ items });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { entries } = z
      .object({ entries: z.array(z.string().trim().toLowerCase().max(254)).min(1).max(500) })
      .parse(req.body);
    const unique = [...new Set(entries.map((entry) => entry.replace(/^@/, '')))];
    const domains = unique.filter((entry) => DOMAIN.test(entry));
    const emails = unique.filter((entry) => z.string().email().safeParse(entry).success);
    await prisma.blockedDomain.createMany({
      data: domains.map((domain) => ({ userId: req.userId!, domain })),
      skipDuplicates: true,
    });
    for (const email of emails) await suppressRecipient(req.userId!, email, 'MANUAL');
    const added = domains.length + emails.length;
    if (!added) throw new HttpError(400, 'Enter valid emails or domains.');
    res.status(201).json({ added, invalid: unique.length - added });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const where = { id, userId: req.userId! };
    const [domains, emails] = await Promise.all([
      prisma.blockedDomain.deleteMany({ where }),
      prisma.suppression.deleteMany({ where }),
    ]);
    if (!domains.count && !emails.count) throw new HttpError(404, 'Entry not found');
    res.status(204).end();
  }),
);

export default router;
