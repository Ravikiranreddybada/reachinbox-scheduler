import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { withLeaderLock } from '../lib/leaderLock.js';
import { syncOne, verifyImapLogin } from '../services/imapSync.js';
import { verifySmtpLogin } from '../services/transports.js';

/**
 * Sender addresses of the signed-in user. Each sender can have its own SMTP
 * login; a sender without one sends through the shared default account.
 */
const router = Router();
const idParam = z.object({ id: z.string().cuid() });
const smtpSchema = z.object({
  user: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(500),
  /** Check the login against the SMTP server first. Skipped for the stream transport. */
  verify: z.boolean().default(true),
});

const server = (port: number) =>
  z.object({
    host: z.string().trim().toLowerCase().min(1).max(253),
    port: z.coerce.number().int().min(1).max(65535).default(port),
    user: z.string().trim().min(1).max(254),
    password: z.string().min(1).max(500),
  });
const accountSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  displayName: z.string().trim().max(120).default(''),
  smtp: server(587).optional(),
  imap: server(993).optional(),
});
const publicFields = {
  id: true,
  email: true,
  displayName: true,
  active: true,
  dailyLimit: true,
  smtpHost: true,
  smtpPort: true,
  smtpUser: true,
  imapHost: true,
  imapPort: true,
  imapUser: true,
  imapSyncedAt: true,
  imapError: true,
  createdAt: true,
} as const;

/** Checks both logins first, so a wrong password shows at once and is never stored. */
async function connectionData(input: Pick<z.infer<typeof accountSchema>, 'smtp' | 'imap'>) {
  const { smtp, imap } = input;
  if (smtp) {
    await verifySmtpLogin(smtp.user, smtp.password, smtp).catch(() => {
      throw new HttpError(422, 'The SMTP server rejected this login.', 'SMTP_LOGIN_REJECTED');
    });
  }
  if (imap) {
    await verifyImapLogin({ ...imap, pass: imap.password }).catch(() => {
      throw new HttpError(422, 'The IMAP server rejected this login.', 'IMAP_LOGIN_REJECTED');
    });
  }
  return {
    ...(smtp
      ? {
          smtpHost: smtp.host,
          smtpPort: smtp.port,
          smtpUser: smtp.user,
          smtpPassword: encryptSecret(smtp.password),
        }
      : {}),
    ...(imap
      ? {
          imapHost: imap.host,
          imapPort: imap.port,
          imapUser: imap.user,
          imapPassword: encryptSecret(imap.password),
          imapLastUid: 0,
          imapUidValidity: null,
          imapError: null,
        }
      : {}),
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const senders = await prisma.sender.findMany({
      where: { userId: req.userId! },
      select: publicFields,
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const stats = await prisma.$queryRaw<
      Array<{ id: string; today: number; bouncedToday: number; sent: number; bounced: number }>
    >`
      SELECT "senderId" AS id,
        count(*) FILTER (WHERE "sentAt" >= date_trunc('day', now()))::int AS today,
        count(*) FILTER (WHERE "bouncedAt" >= date_trunc('day', now()))::int AS "bouncedToday",
        count("sentAt")::int AS sent, count("bouncedAt")::int AS bounced
      FROM "Email" WHERE "userId" = ${req.userId!}
        AND ("sentAt" > now() - interval '30 days' OR "bouncedAt" > now() - interval '30 days')
      GROUP BY 1`;
    res.json({
      items: senders.map((sender) => {
        const row = stats.find((item) => item.id === sender.id);
        const attempts = Math.max(row?.sent ?? 0, row?.bounced ?? 0);
        return {
          ...sender,
          smtpConfigured: !!sender.smtpUser,
          sentToday: row?.today ?? 0,
          bouncedToday: row?.bouncedToday ?? 0,
          sent30: row?.sent ?? 0,
          /** Percent of the last 30 days that did not bounce. Null without any sends. */
          health: attempts ? Math.round((1 - (row?.bounced ?? 0) / attempts) * 100) : null,
        };
      }),
    });
  }),
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = accountSchema.parse(req.body);
    const known = await prisma.sender.count({
      where: { userId: req.userId!, email: input.email },
    });
    if (known) throw new HttpError(409, 'This email account is already added.');
    const sender = await prisma.sender.create({
      data: {
        userId: req.userId!,
        email: input.email,
        displayName: input.displayName || null,
        ...(await connectionData(input)),
      },
      select: publicFields,
    });
    res.status(201).json(sender);
  }),
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const { smtp, imap, ...fields } = accountSchema
      .omit({ email: true })
      .extend({
        displayName: z.string().trim().max(120).optional(),
        active: z.boolean().optional(),
        dailyLimit: z.number().int().min(1).max(10_000).nullable().optional(),
      })
      .parse(req.body);
    const where = { id, userId: req.userId! };
    if (!(await prisma.sender.count({ where }))) throw new HttpError(404, 'Sender not found');
    const data = { ...fields, ...(await connectionData({ smtp, imap })) };
    await prisma.sender.updateMany({ where, data });
    res.json({ id });
  }),
);

/** Reads new mail now, instead of at the next timer run. */
router.post(
  '/:id/sync',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const sender = await prisma.sender.findFirst({ where: { id, userId: req.userId! } });
    if (!sender) throw new HttpError(404, 'Sender not found');
    if (!sender.imapHost || !sender.imapPassword) {
      throw new HttpError(409, 'Connect IMAP for this account first.');
    }
    // The same lock as the timer, so two readers never share one cursor.
    const outcome = await withLeaderLock('inbox', 60_000, () => syncOne(sender));
    if (!outcome.ran) throw new HttpError(409, 'A sync is running already. Try again soon.');
    res.json({ imported: outcome.result });
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    if (await prisma.email.count({ where: { senderId: id, userId: req.userId! } })) {
      throw new HttpError(409, 'This account has email history. Pause it instead.');
    }
    const result = await prisma.sender.deleteMany({ where: { id, userId: req.userId! } });
    if (!result.count) throw new HttpError(404, 'Sender not found');
    res.status(204).end();
  }),
);

router.put(
  '/:id/smtp',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const body = smtpSchema.parse(req.body);
    const owned = await prisma.sender.count({ where: { id, userId: req.userId! } });
    if (!owned) throw new HttpError(404, 'Sender not found');
    if (body.verify) {
      await verifySmtpLogin(body.user, body.password).catch(() => {
        throw new HttpError(422, 'The SMTP server rejected this login.', 'SMTP_LOGIN_REJECTED');
      });
    }
    await prisma.sender.update({
      where: { id },
      data: { smtpUser: body.user, smtpPassword: encryptSecret(body.password) },
    });
    res.json({ id, smtpConfigured: true });
  }),
);

router.delete(
  '/:id/smtp',
  asyncHandler(async (req, res) => {
    const { id } = idParam.parse(req.params);
    const result = await prisma.sender.updateMany({
      where: { id, userId: req.userId! },
      data: { smtpUser: null, smtpPassword: null },
    });
    if (!result.count) throw new HttpError(404, 'Sender not found');
    res.status(204).end();
  }),
);

export default router;
