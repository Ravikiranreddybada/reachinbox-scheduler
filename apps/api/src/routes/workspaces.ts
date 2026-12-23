import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { sessionCookieOptions, WORKSPACE_COOKIE } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';
import { accountSettings } from '../services/accountSettings.js';

const nameSchema = z.object({ name: z.string().trim().min(1).max(80) });
const MAX_WORKSPACES = 20;

/**
 * A workspace is a User row, because every table is already separated by
 * userId. An extra workspace has an owner and cannot sign in by itself.
 */
export const workspaceRoutes = Router();

workspaceRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const me = req.accountId!;
    const rows = await prisma.user.findMany({
      where: {
        OR: [{ id: me }, { ownerId: me }, { members: { some: { userId: me } } }],
      },
      orderBy: { createdAt: 'asc' },
      include: {
        members: { include: { user: { select: { id: true, name: true, email: true } } } },
      },
    });
    res.json({
      activeId: req.userId,
      items: rows.map((row) => ({
        id: row.id,
        name: row.ownerId ? row.name : `${row.name}'s workspace`,
        personal: !row.ownerId,
        owned: row.id === me || row.ownerId === me,
        createdAt: row.createdAt,
        members: row.members.map((member) => member.user),
      })),
    });
  }),
);

workspaceRoutes.post(
  '/',
  asyncHandler(async (req, res) => {
    const { name } = nameSchema.parse(req.body);
    const ownerId = req.accountId!;
    if ((await prisma.user.count({ where: { ownerId } })) >= MAX_WORKSPACES) {
      throw new HttpError(409, `You can keep up to ${MAX_WORKSPACES} workspaces.`);
    }
    const row = await prisma.user.create({
      data: { name, ownerId, email: `workspace-${randomUUID()}@reachinbox.local` },
    });
    res.status(201).json({ id: row.id, name });
  }),
);

/** Only the owner of the extra workspace may change it. */
async function ownedWorkspace(req: Request): Promise<string> {
  const { id } = idParam.parse(req.params);
  if (!(await prisma.user.count({ where: { id, ownerId: req.accountId! } }))) {
    throw new HttpError(404, 'Workspace not found');
  }
  return id;
}

workspaceRoutes.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = await ownedWorkspace(req);
    const { name } = nameSchema.parse(req.body);
    await prisma.user.update({ where: { id }, data: { name } });
    res.json({ id, name });
  }),
);

workspaceRoutes.post(
  '/:id/members',
  asyncHandler(async (req, res) => {
    const id = await ownedWorkspace(req);
    const { email } = z.object({ email: z.string().trim().toLowerCase().email() }).parse(req.body);
    const member = await prisma.user.findFirst({ where: { email, ownerId: null } });
    if (!member) throw new HttpError(404, 'This person must sign up first.');
    if (member.id === req.accountId) throw new HttpError(409, 'You are the owner already.');
    await prisma.workspaceMember.createMany({
      data: [{ workspaceId: id, userId: member.id }],
      skipDuplicates: true,
    });
    res.status(201).json({ id: member.id, name: member.name, email });
  }),
);

workspaceRoutes.delete(
  '/:id/members/:userId',
  asyncHandler(async (req, res) => {
    const id = await ownedWorkspace(req);
    await prisma.workspaceMember.deleteMany({
      where: { workspaceId: id, userId: String(req.params.userId) },
    });
    res.status(204).end();
  }),
);

/** requireAuth checks access on every request, so the cookie is only a choice. */
workspaceRoutes.post(
  '/:id/switch',
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = idParam.parse(req.params);
    res.cookie(WORKSPACE_COOKIE, id, sessionCookieOptions).json({ activeId: id });
  }),
);

export const accountRoutes = Router();

const avatar = z
  .string()
  .max(400_000, 'Use a picture smaller than 300 KB.')
  .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Use a PNG, JPEG or WebP picture.')
  .nullable();

accountRoutes.get(
  '/',
  asyncHandler(async (req, res) => {
    const [account, workspace] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: req.accountId! } }),
      prisma.user.findUniqueOrThrow({ where: { id: req.userId! } }),
    ]);
    res.json({
      name: account.name,
      email: account.email,
      avatarUrl: account.avatarUrl,
      settings: accountSettings.parse(workspace.settings),
    });
  }),
);

accountRoutes.patch(
  '/',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        avatarUrl: avatar.optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(req.body);
    const { settings, ...profile } = body;
    if (Object.keys(profile).length) {
      await prisma.user.update({ where: { id: req.accountId! }, data: profile });
    }
    if (settings) {
      const row = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
      const merged = accountSettings.parse({ ...(row.settings as object), ...settings });
      await prisma.user.update({ where: { id: row.id }, data: { settings: merged } });
    }
    res.json({ ok: true });
  }),
);
