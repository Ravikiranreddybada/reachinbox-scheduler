import type { Email, MemberRole, WorkspaceInvite } from '@prisma/client';
import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { HttpError } from '../http/errors.js';
import { escapeHtml } from '../lib/html.js';
import { prisma, redis } from '../lib/infra.js';
import { enqueueDeliveries } from '../queues/emailQueue.js';
import { systemCampaign } from './inbox.js';
import { domainOf } from './mailDomains.js';
import { queueAccountMail, systemMailEnabled } from './passwordReset.js';
import { hasOwnLogin } from './senderRule.js';

const MAX_PENDING = 50;
const RESEND_SECONDS = 300;
const DAY_MS = 86_400_000;
const PLACEHOLDER = '{{inviteLink}}';
const KEY_PREFIX = 'invite:';
const USE = 'workspace-invite';
const key = new TextEncoder().encode(env.SESSION_SECRET);

/**
 * The link gives the membership only. It does not prove who owns the address:
 * the person who invites can read it in the Sent folder of their own mailbox.
 */
const inviteToken = (inviteId: string) =>
  new SignJWT({ use: USE })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(inviteId)
    .setIssuedAt()
    .setExpirationTime(`${env.INVITE_DAYS}d`)
    .sign(key);

/** After "#", so the token never reaches a web server log. */
export const inviteLink = async (inviteId: string): Promise<string> =>
  `${env.WEB_ORIGIN}/signup#invite=${await inviteToken(inviteId)}`;

export const isInviteMail = (email: Pick<Email, 'idempotencyKey'>): boolean =>
  email.idempotencyKey.startsWith(KEY_PREFIX);

/** The link is made at the moment of sending, so no usable token is ever stored. */
export async function fillInviteBody(
  email: Pick<Email, 'idempotencyKey'>,
  body: string,
): Promise<string> {
  const inviteId = email.idempotencyKey.split(':')[1]!;
  return body.replaceAll(PLACEHOLDER, await inviteLink(inviteId));
}

interface Letter {
  subject: string;
  body: string;
  idempotencyKey: string;
}

function inviteLetter(
  invite: Pick<WorkspaceInvite, 'id' | 'email'>,
  workspace: string,
  inviter: { name: string; email: string },
): Letter {
  const person = `<b>${escapeHtml(inviter.name)}</b> (${escapeHtml(inviter.email)})`;
  return {
    subject: `${inviter.name} invited you to ${workspace} on SupMail`,
    body: `<p>${person} invited you to the workspace <b>${escapeHtml(workspace)}</b> on SupMail.</p>
<p><a href="${PLACEHOLDER}">Join the workspace</a></p>
<p>Sign up with this address: ${escapeHtml(invite.email)}. The link works for ${env.INVITE_DAYS} days. If you do not know this person, ignore this email.</p>`,
    idempotencyKey: `${KEY_PREFIX}${invite.id}:${randomUUID()}`,
  };
}

/** A connected mailbox of the workspace, or of the person who invites. */
async function mailboxFor(workspaceId: string, accountId: string, recipient: string) {
  for (const userId of [workspaceId, accountId]) {
    const [senders, suppressed, blocked] = await Promise.all([
      prisma.sender.findMany({
        where: { userId, active: true, quarantinedAt: null, smtpUser: { not: null } },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.suppression.count({ where: { userId, email: recipient } }),
      prisma.blockedDomain.count({ where: { userId, domain: domainOf(recipient) } }),
    ]);
    // The worker would cancel an email to a blocked address without a word.
    const sender = suppressed || blocked ? undefined : senders.find(hasOwnLogin);
    if (sender) return sender;
  }
  return null;
}

/** Queues the letter. Returns the address it leaves from, or null when nothing here can send it. */
async function mailInvite(
  workspaceId: string,
  accountId: string,
  recipient: string,
  letter: Letter,
): Promise<string | null> {
  if (systemMailEnabled) {
    return queueAccountMail(recipient, {
      key: 'system:invite',
      name: 'Workspace invite',
      ...letter,
    });
  }
  const sender = await mailboxFor(workspaceId, accountId, recipient);
  if (!sender) return null;
  const campaign = await systemCampaign(sender.userId, 'INVITE');
  const email = await prisma.email.create({
    data: {
      ...letter,
      userId: sender.userId,
      senderId: sender.id,
      campaignId: campaign.id,
      recipient,
      scheduledAt: new Date(),
    },
  });
  await enqueueDeliveries([email]);
  return sender.email;
}

export interface InviteResult {
  invite: Pick<WorkspaceInvite, 'id' | 'email' | 'role' | 'expiresAt'>;
  /** The address the email leaves from. Null: no email was sent, so the link must be shared by hand. */
  sentFrom: string | null;
  link: string | null;
}

/** Invites an address that has no account yet. The same call again sends a new email. */
export async function inviteToWorkspace(
  workspaceId: string,
  accountId: string,
  email: string,
  role: MemberRole,
): Promise<InviteResult> {
  const now = Date.now();
  const others = await prisma.workspaceInvite.count({
    where: { workspaceId, email: { not: email }, expiresAt: { gt: new Date(now) } },
  });
  if (others >= MAX_PENDING) {
    throw new HttpError(409, `Up to ${MAX_PENDING} invites can wait at the same time.`);
  }
  const cooldown = `invite-mail:${workspaceId}:${email}`;
  if (!(await redis.set(cooldown, '1', 'EX', RESEND_SECONDS, 'NX'))) {
    throw new HttpError(
      409,
      `This person got an invite a moment ago. Wait ${RESEND_SECONDS / 60} minutes to send it again.`,
      'INVITE_COOLDOWN',
    );
  }
  let sentFrom: string | null = null;
  try {
    const expiresAt = new Date(now + env.INVITE_DAYS * DAY_MS);
    const invite = await prisma.workspaceInvite.upsert({
      where: { workspaceId_email: { workspaceId, email } },
      create: { workspaceId, email, role, invitedById: accountId, expiresAt },
      update: { role, invitedById: accountId, expiresAt },
    });
    const [workspace, inviter] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } }),
      prisma.user.findUniqueOrThrow({
        where: { id: accountId },
        select: { name: true, email: true },
      }),
    ]);
    const letter = inviteLetter(invite, workspace.name, inviter);
    sentFrom = await mailInvite(workspaceId, accountId, email, letter);
    return {
      invite: { id: invite.id, email, role, expiresAt },
      sentFrom,
      link: sentFrom ? null : await inviteLink(invite.id),
    };
  } finally {
    // Nothing was sent, so there is nothing to wait for.
    if (!sentFrom) await redis.del(cooldown);
  }
}

/** Turns invites into memberships. A lost race with a cancel gives nothing. */
async function join(user: { id: string }, invites: WorkspaceInvite[]): Promise<number> {
  let joined = 0;
  for (const invite of invites) {
    joined += await prisma.$transaction(async (tx) => {
      const taken = await tx.workspaceInvite.deleteMany({ where: { id: invite.id } });
      if (!taken.count) return 0;
      await tx.workspaceMember.createMany({
        data: [{ workspaceId: invite.workspaceId, userId: user.id, role: invite.role }],
        skipDuplicates: true,
      });
      await tx.auditLog.create({
        data: {
          workspaceId: invite.workspaceId,
          actorId: user.id,
          action: 'member.joined',
          targetId: user.id,
          details: { inviteId: invite.id, email: invite.email, role: invite.role },
        },
      });
      return 1;
    });
  }
  return joined;
}

/** Accepts every open invite of an address. Call it only when the address was just proven. */
export async function joinInvited(user: { id: string }, provenEmail: string): Promise<void> {
  const invites = await prisma.workspaceInvite.findMany({
    where: { email: provenEmail, expiresAt: { gt: new Date() } },
  });
  await join(user, invites);
}

/** A used link still opens the workspace for the person who used it. */
async function joinedBefore(accountId: string, inviteId: string): Promise<string | null> {
  const entry = await prisma.auditLog.findFirst({
    where: {
      actorId: accountId,
      action: 'member.joined',
      details: { path: ['inviteId'], equals: inviteId },
    },
    select: { workspaceId: true },
  });
  if (!entry) return null;
  const { workspaceId } = entry;
  const member = await prisma.workspaceMember.count({ where: { workspaceId, userId: accountId } });
  return member ? workspaceId : null;
}

/** Accepts the invite of a link. The account must have the invited address. */
export async function joinByToken(accountId: string, token: string): Promise<string> {
  const gone = new HttpError(
    400,
    'This invite is not valid any more. Ask for a new one.',
    'INVITE_INVALID',
  );
  const payload = await jwtVerify(token, key, { algorithms: ['HS256'] })
    .then((result) => result.payload)
    .catch(() => null);
  if (payload?.use !== USE || !payload.sub) throw gone;
  const [invite, account] = await Promise.all([
    prisma.workspaceInvite.findUnique({ where: { id: payload.sub } }),
    prisma.user.findUniqueOrThrow({ where: { id: accountId }, select: { id: true, email: true } }),
  ]);
  if (!invite) {
    const before = await joinedBefore(accountId, payload.sub);
    if (before) return before;
    throw gone;
  }
  if (invite.expiresAt <= new Date()) throw gone;
  if (invite.email !== account.email) {
    throw new HttpError(
      403,
      'This invite is for another address. Log in with the address that got the email.',
      'INVITE_OTHER_ADDRESS',
    );
  }
  if (!(await join(account, [invite]))) throw gone;
  return invite.workspaceId;
}
