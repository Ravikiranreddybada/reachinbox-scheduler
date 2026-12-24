import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idList, idParam, pageQuery, skipTake } from '../http/pagination.js';
import { prisma } from '../lib/infra.js';
import { checkLeads } from '../services/mailDomains.js';
import {
  addToList,
  importLeads,
  leadFields,
  leadFilters,
  leadWhere,
  MAX_IMPORT,
} from '../services/leads.js';

const router = Router();
const listQuery = leadFilters.extend(pageQuery);
const importSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_IMPORT),
  listId: z.string().cuid().optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = listQuery.parse(req.query);
    const where = leadWhere(req.userId!, query);
    const [items, total] = await Promise.all([
      prisma.lead.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...skipTake(query),
        include: {
          lists: { select: { list: { select: { id: true, name: true } } } },
          _count: { select: { campaigns: true } },
        },
      }),
      prisma.lead.count({ where }),
    ]);
    res.json({
      items: items.map(({ lists, _count, ...lead }) => ({
        ...lead,
        lists: lists.map((row) => row.list),
        campaigns: _count.campaigns,
      })),
      total,
      page: query.page,
      limit: query.limit,
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = leadFields.extend({ listId: z.string().cuid().optional() }).parse(req.body);
    const { listId, ...lead } = body;
    const result = await importLeads(req.userId!, [lead]);
    if (listId) await addToList(req.userId!, listId, result.leadIds);
    res.status(201).json({ id: result.leadIds[0] });
  }),
);

router.post(
  '/import',
  asyncHandler(async (req, res) => {
    const body = importSchema.parse(req.body);
    const result = await importLeads(req.userId!, body.rows);
    if (body.listId) await addToList(req.userId!, body.listId, result.leadIds);
    res.status(201).json(result);
  }),
);

/** Checks the mail domain of each address. No message is sent to the person. */
router.post(
  '/check',
  asyncHandler(async (req, res) => {
    const { ids } = idList.parse(req.body);
    res.json(await checkLeads(req.userId!, ids));
  }),
);

router.post(
  '/delete',
  asyncHandler(async (req, res) => {
    const { ids } = idList.parse(req.body);
    const active = await prisma.campaignLead.count({
      where: { leadId: { in: ids }, status: 'ACTIVE', campaign: { userId: req.userId! } },
    });
    if (active) {
      throw new HttpError(409, 'Some leads are in a running campaign. Remove them there first.');
    }
    const result = await prisma.lead.deleteMany({
      where: { id: { in: ids }, userId: req.userId! },
    });
    res.json({ deleted: result.count });
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    // Built from the raw keys, so a field that is not sent is not reset to its default.
    const sent = Object.keys((req.body ?? {}) as object);
    const parsed = leadFields.partial().parse(req.body);
    const data = Object.fromEntries(Object.entries(parsed).filter(([key]) => sent.includes(key)));
    const result = await prisma.lead.updateMany({ where: { id, userId: req.userId! }, data });
    if (!result.count) throw new HttpError(404, 'Lead not found');
    res.json({ id });
  }),
);

export default router;
