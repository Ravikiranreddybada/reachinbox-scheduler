import type { CampaignKind, Prisma } from '@prisma/client';
import { closeStreamsOf } from '../events/publisher.js';
import { endSessions } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';

const PAUSE_REASON =
  'You signed in with Google for the first time, so SupMail removed the saved login of this mailbox. Connect it again.';

const HOLD_REASON = 'Written before Google confirmed your email. Check it before it is sent.';

/** Removes every way into these workspaces, and every way their data leaves them. */
async function removeAccess(tx: Prisma.TransactionClient, accountId: string, ids: string[]) {
  const inWorkspaces = { userId: { in: ids } };
  const keys = await tx.apiKey.deleteMany({
    where: { OR: [inWorkspaces, { createdById: accountId }] },
  });
  const members = await tx.workspaceMember.deleteMany({ where: { workspaceId: { in: ids } } });
  const invites = await tx.workspaceInvite.deleteMany({
    where: { OR: [{ workspaceId: { in: ids } }, { invitedById: accountId }] },
  });
  const webhooks = await tx.webhook.deleteMany({ where: inWorkspaces });
  const slack = await tx.slackConnection.deleteMany({ where: inWorkspaces });
  const hubspot = await tx.hubspotConnection.deleteMany({ where: inWorkspaces });
  const push = await tx.pushSubscription.deleteMany({
    where: { OR: [{ workspaceId: { in: ids } }, { accountId }] },
  });
  // The rows stay, because sent emails point to them. Paused, they send nothing.
  const mailboxes = await tx.sender.updateMany({
    where: inWorkspaces,
    data: {
      active: false,
      quarantinedAt: new Date(),
      quarantineReason: PAUSE_REASON,
      smtpUser: null,
      smtpPassword: null,
      smtpHost: null,
      smtpPort: null,
      imapUser: null,
      imapPassword: null,
      imapHost: null,
      imapPort: null,
      oauthProvider: null,
      oauthRefreshToken: null,
      replyTo: null,
      trackingDomain: null,
    },
  });
  return {
    keys: keys.count,
    members: members.count,
    invites: invites.count,
    webhooks: webhooks.count,
    connections: slack.count + hubspot.count,
    push: push.count,
    mailboxes: mailboxes.count,
  };
}

/** Mail that was written before the claim waits until the owner looks at it. */
async function holdMail(tx: Prisma.TransactionClient, ids: string[]) {
  const visible: CampaignKind[] = ['QUICK', 'SEQUENCE'];
  const paused = await tx.campaign.updateMany({
    where: {
      userId: { in: ids },
      status: 'ACTIVE',
      OR: [{ kind: 'SEQUENCE' }, { kind: 'QUICK', emails: { some: { status: 'SCHEDULED' } } }],
    },
    data: { status: 'PAUSED', pausedReason: HOLD_REASON },
  });
  // Replies and test sends have no Resume button, so a hold would keep them for ever.
  const cancelled = await tx.email.updateMany({
    where: {
      userId: { in: ids },
      status: 'SCHEDULED',
      campaign: { kind: { notIn: visible } },
    },
    data: { status: 'CANCELLED', errorMessage: HOLD_REASON },
  });
  // A sheet that refreshes by itself could keep changing the leads from outside.
  const sheets = await tx.leadSheet.updateMany({
    where: { userId: { in: ids }, refreshHours: { not: null } },
    data: { refreshHours: null, nextRefreshAt: null },
  });
  return { campaigns: paused.count, cancelled: cancelled.count, sheets: sheets.count };
}

/** Hidden copies and links would keep sending data out after the mailboxes are resumed. */
async function removeCopies(tx: Prisma.TransactionClient, ids: string[]) {
  await tx.user.updateMany({ where: { id: { in: ids } }, data: { aiKey: null, aiKeySetAt: null } });
  await tx.$executeRaw`
    UPDATE "User" SET "settings" = "settings" - 'cc' - 'bcc' - 'calendarUrl'
    WHERE "id" = ANY(${ids})`;
  await tx.$executeRaw`
    UPDATE "Campaign" SET "options" = "options" - 'cc' - 'bcc'
    WHERE "userId" = ANY(${ids})`;
  await tx.sequenceStep.updateMany({
    where: { campaign: { userId: { in: ids } } },
    data: { cc: [], bcc: [] },
  });
}

/**
 * Google proved who owns the address of an account that was made without that
 * proof. Another person may have made it first, so everything that gives access
 * goes. Leads, campaigns and history stay.
 *
 * The order matters: the password goes first, so no new session can start, then
 * the sessions, then the rest. The caller links Google only after this, so when
 * a step fails the next sign-in runs all of it again.
 *
 * Returns the moment the old sessions ended: the new session must start after it.
 */
export async function claimAccount(accountId: string): Promise<number> {
  await prisma.user.update({ where: { id: accountId }, data: { passwordHash: null } });
  const endedAt = await endSessions(accountId);

  const owned = await prisma.user.findMany({ where: { ownerId: accountId }, select: { id: true } });
  const ids = [accountId, ...owned.map((row) => row.id)];
  const removed = await prisma.$transaction(async (tx) => {
    const counts = {
      ...(await removeAccess(tx, accountId, ids)),
      ...(await holdMail(tx, ids)),
    };
    await removeCopies(tx, ids);
    await tx.auditLog.create({
      data: {
        workspaceId: accountId,
        actorId: accountId,
        action: 'account.claimed',
        details: counts,
      },
    });
    if (Object.values(counts).some((count) => count > 0)) {
      await tx.notification.create({
        data: {
          userId: accountId,
          type: 'account.claimed',
          title: 'Your account is now secured with Google',
          body: 'This account was made before Google confirmed your email. We removed its API keys, webhooks, members and connected services, and paused its mailboxes, campaigns and sheet updates. Your leads and campaigns are still here. Check them before you resume.',
          href: '/email-accounts',
        },
      });
    }
    return counts;
  });
  await Promise.all(ids.map(closeStreamsOf));
  logger.info({ event: 'auth.account_claimed', userId: accountId, ...removed });
  return endedAt;
}
