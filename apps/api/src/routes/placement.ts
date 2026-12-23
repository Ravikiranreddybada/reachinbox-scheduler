import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { enqueueDeliveries } from '../queues/emailQueue.js';
import { systemCampaign } from '../services/inbox.js';

/**
 * Sends a real test email from chosen accounts to the user's own connected
 * mailboxes, then looks for it there. Only own mailboxes are checked.
 */
const router = Router();
const MAX_EMAILS = 50;
const senderList = z.array(z.string().cuid()).min(1).max(20);
const schema = z.object({
  name: z.string().trim().min(1).max(120),
  subject: z
    .string()
    .trim()
    .min(1)
    .max(998)
    .refine((value) => !/[\r\n]/.test(value), 'Subject must be a single line'),
  body: z.string().min(1).max(100_000),
  senderIds: senderList,
  seedIds: senderList,
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const tests = await prisma.placementTest.findMany({
      where: { userId: req.userId! },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        results: {
          include: {
            seed: { select: { email: true } },
            email: { select: { status: true, sender: { select: { email: true } } } },
          },
        },
      },
    });
    res.json({
      items: tests.map(({ results, ...test }) => ({
        ...test,
        results: results.map((row) => ({
          id: row.id,
          from: row.email.sender.email,
          to: row.seed.email,
          folder: row.folder,
          status: row.email.status,
          checkedAt: row.checkedAt,
        })),
      })),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId!;
    const input = schema.parse(req.body);
    const [senders, seeds] = await Promise.all([
      prisma.sender.findMany({ where: { userId, id: { in: input.senderIds }, active: true } }),
      prisma.sender.findMany({
        where: { userId, id: { in: input.seedIds }, imapHost: { not: null } },
      }),
    ]);
    const pairs = senders.flatMap((sender) =>
      seeds.filter((seed) => seed.id !== sender.id).map((seed) => ({ sender, seed })),
    );
    if (!pairs.length) {
      throw new HttpError(
        422,
        'Choose a sending account and a different mailbox with IMAP connected.',
        'NOT_READY',
      );
    }
    if (pairs.length > MAX_EMAILS) {
      throw new HttpError(422, `One test can send up to ${MAX_EMAILS} emails.`);
    }
    const campaign = await systemCampaign(userId, 'PLACEMENT');
    const test = await prisma.$transaction(async (tx) => {
      const created = await tx.placementTest.create({
        data: { userId, name: input.name, subject: input.subject },
      });
      for (const { sender, seed } of pairs) {
        const email = await tx.email.create({
          data: {
            userId,
            senderId: sender.id,
            campaignId: campaign.id,
            recipient: seed.email,
            subject: input.subject,
            body: sanitizeEmailHtml(input.body),
            scheduledAt: new Date(),
            idempotencyKey: `placement:${created.id}:${sender.id}:${seed.id}`,
          },
        });
        await tx.placementResult.create({
          data: { testId: created.id, emailId: email.id, seedId: seed.id },
        });
      }
      return created;
    });
    const emails = await prisma.email.findMany({
      where: { placement: { testId: test.id } },
      select: { id: true, scheduledAt: true },
    });
    await enqueueDeliveries(emails);
    res.status(202).json({ ...test, emails: emails.length });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.placementTest.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Test not found');
    res.status(204).end();
  }),
);

export default router;
