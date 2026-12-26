import { Router } from 'express';
import { z } from 'zod';
import { scheduleSchema } from '../domain/campaignConfig.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { htmlToText, sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { leadFilters } from '../services/leads.js';

const MAX_ITEMS = 200;
const name = z.string().trim().min(1).max(120);
const html = z.string().max(100_000).transform(sanitizeEmailHtml);

/** The part of a Prisma model that the shared routes use. */
interface Store {
  findMany(args: object): Promise<unknown[]>;
  count(args: object): Promise<number>;
  create(args: object): Promise<unknown>;
  updateMany(args: object): Promise<{ count: number }>;
  deleteMany(args: object): Promise<{ count: number }>;
}

/** List, create, change and delete for simple items that one user owns. */
function ownedItems<T extends z.ZodRawShape>(store: Store, label: string, schema: z.ZodObject<T>) {
  const router = Router();
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const items = await store.findMany({
        where: { userId: req.userId! },
        orderBy: { createdAt: 'desc' },
        take: MAX_ITEMS,
      });
      res.json({ items });
    }),
  );
  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const data = schema.parse(req.body);
      if ((await store.count({ where: { userId: req.userId! } })) >= MAX_ITEMS) {
        throw new HttpError(409, `You can keep up to ${MAX_ITEMS} items here.`);
      }
      res.status(201).json(await store.create({ data: { ...data, userId: req.userId! } }));
    }),
  );
  router.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const { id } = idParam.parse(req.params);
      const data = schema.parse(req.body);
      const result = await store.updateMany({ where: { id, userId: req.userId! }, data });
      if (!result.count) throw new HttpError(404, `${label} not found`);
      res.json({ id });
    }),
  );
  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const { id } = idParam.parse(req.params);
      const result = await store.deleteMany({ where: { id, userId: req.userId! } });
      if (!result.count) throw new HttpError(404, `${label} not found`);
      res.status(204).end();
    }),
  );
  return router;
}

const signatureSchema = z.object({
  name,
  body: html.default(''),
  isDefault: z.boolean().default(false),
});

export const templateRoutes = ownedItems(
  prisma.template as unknown as Store,
  'Template',
  z.object({
    name,
    category: z.string().trim().max(60).default('Custom'),
    subject: z.string().trim().max(998).default(''),
    body: html.refine((value) => htmlToText(value).trim() !== '', 'Write the template text first.'),
  }),
);
export const signatureRoutes = Router();
/** A new default signature replaces the old one, so there is never more than one. */
signatureRoutes.use(
  asyncHandler(async (req, _res, next) => {
    const changes = req.method === 'POST' || req.method === 'PUT';
    if (changes && signatureSchema.safeParse(req.body).data?.isDefault) {
      await prisma.signature.updateMany({
        where: { userId: req.userId!, isDefault: true },
        data: { isDefault: false },
      });
    }
    next();
  }),
);
signatureRoutes.use(ownedItems(prisma.signature as unknown as Store, 'Signature', signatureSchema));
/** Start and end dates belong to one campaign, so a template never keeps them. */
export const scheduleTemplateRoutes = ownedItems(
  prisma.scheduleTemplate as unknown as Store,
  'Schedule template',
  z.object({
    name: z.string().trim().min(1).max(80),
    schedule: scheduleSchema.transform(({ startsAt: _start, endsAt: _end, ...rest }) => rest),
  }),
);
export const savedSearchRoutes = ownedItems(
  prisma.savedSearch as unknown as Store,
  'Saved search',
  z.object({ name, filters: leadFilters }),
);
