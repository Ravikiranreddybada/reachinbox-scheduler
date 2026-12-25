import { env } from '../config/env.js';
import { isCaptureHost } from '../domain/systemMail.js';
import { prisma } from '../lib/infra.js';

/**
 * Which From addresses may be used. A mailbox with its own login is proved by
 * that login. Without one, mail leaves through the server's shared account, so
 * the address must be the person's own.
 */

/** True when the shared account only captures mail (Ethereal, stream): nothing is delivered. */
export const TEST_MODE = env.DELIVERY_TRANSPORT === 'stream' || isCaptureHost(env.ETHEREAL_HOST);

export const NOT_CONNECTED_MESSAGE =
  'This mailbox is not connected. Connect it in Email Accounts, or send from your login email.';

export function hasOwnLogin(sender: {
  smtpUser: string | null;
  smtpPassword: string | null;
  oauthRefreshToken: string | null;
}): boolean {
  return Boolean(sender.smtpUser && (sender.smtpPassword || sender.oauthRefreshToken));
}

/**
 * True when `address` belongs to the owner of the workspace and Google confirmed
 * it. Members do not count: an admin can add anyone by email.
 */
async function isOwnersAddress(workspaceId: string, address: string): Promise<boolean> {
  const workspace = await prisma.user.findUnique({
    where: { id: workspaceId },
    select: { email: true, googleId: true, owner: { select: { email: true, googleId: true } } },
  });
  const owner = workspace?.owner ?? workspace;
  return Boolean(owner?.googleId && owner.email === address);
}

/** The rule for a send that a signed-in person asks for now. */
export async function maySendFrom(
  workspaceId: string,
  accountId: string,
  address: string,
): Promise<boolean> {
  const sender = await prisma.sender.findUnique({
    where: { userId_email: { userId: workspaceId, email: address } },
  });
  if (sender && hasOwnLogin(sender)) return true;
  if (!TEST_MODE) return isOwnersAddress(workspaceId, address);
  // Nothing is delivered, so an email and password account may use its own address too.
  const account = await prisma.user.findUnique({
    where: { id: accountId },
    select: { email: true },
  });
  return account?.email === address;
}

/** The same rule at the moment of delivery, when no person is waiting. */
export async function mayDeliverFrom(
  workspaceId: string,
  sender: Parameters<typeof hasOwnLogin>[0] & { email: string },
): Promise<boolean> {
  return TEST_MODE || hasOwnLogin(sender) || isOwnersAddress(workspaceId, sender.email);
}

/** True when an email from this mailbox goes only to the test server. */
export function reachesNobody(sender: Parameters<typeof hasOwnLogin>[0]): boolean {
  // The stream transport delivers nothing, whatever the mailbox says.
  return env.DELIVERY_TRANSPORT === 'stream' || (TEST_MODE && !hasOwnLogin(sender));
}
