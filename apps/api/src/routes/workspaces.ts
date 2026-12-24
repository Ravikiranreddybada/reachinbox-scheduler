import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { roleIn, sessionCookieOptions, WORKSPACE_COOKIE } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';
import { atLeast, ROLE_DENIED } from '../lib/roles.js';
import { accountSettings } from '../services/accountSettings.js';
import { recordAudit } from '../services/audit.js';

const nameSchema = z.object({ name: z.string().trim().min(1).max(80) });
const memberRole = z.enum(['ADMIN', 'MEMBER', 'VIEWER']);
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
        members: {
          orderBy: { createdAt: 'asc' },
          include: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    });
    res.json({
      activeId: req.userId,
      items: rows.map((row) => {
        const owned = row.id === me || row.ownerId === me;
        return {
          id: row.id,
          name: row.ownerId ? row.name : `${row.name}'s workspace`,
          personal: !row.ownerId,
          owned,
          role: owned ? 'OWNER' : (row.members.find((m) => m.userId === me)?.role ?? 'VIEWER'),
          createdAt: row.createdAt,
          members: row.members.map((member) => ({ ...member.user, role: member.role })),
        };
      }),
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
      data: { name, ownerId, email: `workspace-${randomUUID()}@supmail.local` },
    });
    res.status(201).json({ id: row.id, name });
  }),
);

/** Only the owner of the extra workspace may rename it. */
async function ownedWorkspace(req: Request): Promise<string> {
  const { id } = idParam.parse(req.params);
  if (!(await prisma.user.count({ where: { id, ownerId: req.accountId! } }))) {
    throw new HttpError(404, 'Workspace not found');
  }
  return id;
}

/** The owner and admins of an extra workspace may manage its members. */
async function managedWorkspace(req: Request): Promise<string> {
  const { id } = idParam.parse(req.params);
  const role = await roleIn(req.accountId!, id);
  const extra = await prisma.user.count({ where: { id, ownerId: { not: null } } });
  if (!role || !extra) throw new HttpError(404, 'Workspace not found');
  if (!atLeast(role, 'ADMIN')) throw new HttpError(403, ROLE_DENIED, 'ROLE_FORBIDDEN');
  return id;
}

workspaceRoutes.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = await ownedWorkspace(req);
    const { name } = nameSchema.parse(req.body);
    await prisma.user.update({ where: { id }, data: { name } });
    await recordAudit(req, 'workspace.renamed', { name }, id);
    res.json({ id, name });
  }),
);

workspaceRoutes.post(
  '/:id/members',
  asyncHandler(async (req, res) => {
    const id = await managedWorkspace(req);
    const { email, role } = z
      .object({
        email: z.string().trim().toLowerCase().email(),
        role: memberRole.default('MEMBER'),
      })
      .parse(req.body);
    const member = await prisma.user.findFirst({ where: { email, ownerId: null } });
    if (!member) throw new HttpError(404, 'This person must sign up first.');
    if (await prisma.user.count({ where: { id, ownerId: member.id } })) {
      throw new HttpError(409, 'This person owns the workspace already.');
    }
    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: id, userId: member.id } },
      create: { workspaceId: id, userId: member.id, role },
      update: { role },
    });
    await recordAudit(req, 'member.added', { memberId: member.id, email, role }, id);
    res.status(201).json({ id: member.id, name: member.name, email, role });
  }),
);

workspaceRoutes.patch(
  '/:id/members/:userId',
  asyncHandler(async (req, res) => {
    const id = await managedWorkspace(req);
    const { role } = z.object({ role: memberRole }).parse(req.body);
    const userId = String(req.params.userId);
    const result = await prisma.workspaceMember.updateMany({
      where: { workspaceId: id, userId },
      data: { role },
    });
    if (!result.count) throw new HttpError(404, 'Member not found');
    await recordAudit(req, 'member.role_changed', { memberId: userId, role }, id);
    res.json({ id: userId, role });
  }),
);

/** Admins remove members. Anyone may remove themselves, which is how a member leaves. */
workspaceRoutes.delete(
  '/:id/members/:userId',
  asyncHandler(async (req, res) => {
    const userId = String(req.params.userId);
    const id =
      userId === req.accountId ? idParam.parse(req.params).id : await managedWorkspace(req);
    const result = await prisma.workspaceMember.deleteMany({
      where: { workspaceId: id, userId },
    });
    if (result.count) await recordAudit(req, 'member.removed', { memberId: userId }, id);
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

/** How the screens look. Any role may change these; the rest change how mail is sent. */
const VIEW_SETTINGS = new Set(['theme', 'scheduledView', 'remindersView']);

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
      id: account.id,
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
      const shared = Object.keys(settings).filter((key) => !VIEW_SETTINGS.has(key));
      if (shared.length && !atLeast(req.role!, 'ADMIN')) {
        throw new HttpError(403, ROLE_DENIED, 'ROLE_FORBIDDEN');
      }
      const row = await prisma.user.findUniqueOrThrow({ where: { id: req.userId! } });
      const merged = accountSettings.parse({ ...(row.settings as object), ...settings });
      await prisma.user.update({ where: { id: row.id }, data: { settings: merged } });
      if (shared.length) await recordAudit(req, 'settings.changed', { keys: shared });
    }
    res.json({ ok: true });
  }),
);
