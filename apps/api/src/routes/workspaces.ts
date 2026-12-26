import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../http/asyncHandler.js';
import { env } from '../config/env.js';
import { HttpError } from '../http/errors.js';
import { idParam } from '../http/pagination.js';
import { redisRateLimit } from '../http/rateLimit.js';
import { roleIn, sessionCookieOptions, WORKSPACE_COOKIE } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';
import { atLeast, ROLE_DENIED } from '../lib/roles.js';
import { accountSettings } from '../services/accountSettings.js';
import { inBackground, notify } from '../services/activity.js';
import { recordAudit } from '../services/audit.js';
import { deleteWorkspace } from '../services/workspaceDelete.js';
import { inviteToWorkspace, joinByToken } from '../services/workspaceInvites.js';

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
        invites: {
          where: { expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, email: true, role: true, expiresAt: true },
        },
      },
    });
    res.json({
      activeId: req.userId,
      items: rows.map((row) => {
        const owned = row.id === me || row.ownerId === me;
        const role = owned
          ? 'OWNER'
          : (row.members.find((member) => member.userId === me)?.role ?? 'VIEWER');
        return {
          id: row.id,
          name: row.ownerId ? row.name : `${row.name}'s workspace`,
          personal: !row.ownerId,
          owned,
          role,
          createdAt: row.createdAt,
          members: row.members.map((member) => ({ ...member.user, role: member.role })),
          // Only the people who manage members see who is invited.
          invites: atLeast(role, 'ADMIN') ? row.invites : [],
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

/** Everything in the workspace goes with it, for every member. */
workspaceRoutes.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = await ownedWorkspace(req);
    const { name } = await prisma.user.findUniqueOrThrow({ where: { id }, select: { name: true } });
    const { emails } = await deleteWorkspace(id);
    // Its own log is gone, so the entry goes to the personal workspace of the owner.
    await recordAudit(req, 'workspace.deleted', { name, emails }, req.accountId!, id);
    if (req.cookies?.[WORKSPACE_COOKIE] === id) {
      res.clearCookie(WORKSPACE_COOKIE, { ...sessionCookieOptions, maxAge: undefined });
    }
    res.status(204).end();
  }),
);

/** Joins the workspace of an invite link and opens it. */
workspaceRoutes.post(
  '/invites/accept',
  asyncHandler(async (req, res) => {
    const { token } = z.object({ token: z.string().min(20).max(2000) }).parse(req.body);
    const id = await joinByToken(req.accountId!, token);
    res.cookie(WORKSPACE_COOKIE, id, sessionCookieOptions).json({ activeId: id });
  }),
);

workspaceRoutes.delete(
  '/:id/invites/:inviteId',
  asyncHandler(async (req, res) => {
    const id = await managedWorkspace(req);
    const inviteId = String(req.params.inviteId);
    const invite = await prisma.workspaceInvite.findFirst({
      where: { id: inviteId, workspaceId: id },
    });
    if (invite) {
      await prisma.workspaceInvite.deleteMany({ where: { id: invite.id } });
      await recordAudit(req, 'member.invite_cancelled', { email: invite.email }, id, invite.id);
    }
    res.status(204).end();
  }),
);

/** Every invite can send an email to a stranger, so one person cannot send many. */
const inviteLimit = redisRateLimit({
  bucket: 'workspace-invite',
  limit: env.INVITE_HOURLY_LIMIT,
  windowMs: 60 * 60_000,
  subject: (req) => req.accountId!,
});

/** Adds a person who has an account. Anyone else gets an invite by email. */
workspaceRoutes.post(
  '/:id/members',
  inviteLimit,
  asyncHandler(async (req, res) => {
    const id = await managedWorkspace(req);
    const { email, role } = z
      .object({
        email: z.string().trim().toLowerCase().email().max(254),
        role: memberRole.default('MEMBER'),
      })
      .parse(req.body);
    const member = await prisma.user.findFirst({ where: { email, ownerId: null } });
    if (!member) {
      const { invite, sentFrom, link } = await inviteToWorkspace(id, req.accountId!, email, role);
      const details = { email, role, emailed: Boolean(sentFrom) };
      await recordAudit(req, 'member.invited', details, id, invite.id);
      return void res.status(202).json({ invite, sentFrom, link });
    }
    if (await prisma.user.count({ where: { id, ownerId: member.id } })) {
      throw new HttpError(409, 'This person owns the workspace already.');
    }
    const known = await prisma.workspaceMember.count({
      where: { workspaceId: id, userId: member.id },
    });
    await prisma.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: id, userId: member.id } },
      create: { workspaceId: id, userId: member.id, role },
      update: { role },
    });
    await prisma.workspaceInvite.deleteMany({ where: { workspaceId: id, email } });
    if (!known) inBackground(tellAdded(member.id, id), 'member.added_notice');
    await recordAudit(req, 'member.added', { memberId: member.id, email, role }, id);
    res.status(201).json({ id: member.id, name: member.name, email, role });
  }),
);

/** An admin who lost that role must not come back through an invite of their own. */
const endInvitesBy = (workspaceId: string, invitedById: string) =>
  prisma.workspaceInvite.deleteMany({ where: { workspaceId, invitedById } });

async function tellAdded(memberId: string, workspaceId: string): Promise<void> {
  const { name } = await prisma.user.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { name: true },
  });
  await notify(memberId, {
    type: 'workspace.added',
    title: `You were added to ${name}`,
    body: 'Open it from the workspace menu at the top.',
  });
}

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
    if (role !== 'ADMIN') await endInvitesBy(id, userId);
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
    await endInvitesBy(id, userId);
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
