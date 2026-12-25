import { sendNotification, WebPushError } from 'web-push';
import { env } from '../config/env.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';

/** Web push (I32) is on only when the server has a VAPID key pair and a contact. */
export const pushEnabled = () =>
  Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);

const MAX_DEVICES = 200;

/**
 * Shows a notification on every browser that turned push on for this
 * workspace. A browser whose person left the workspace, or that the push
 * service no longer knows (404 or 410), is removed.
 */
export async function pushToWorkspace(
  workspaceId: string,
  data: { title: string; body?: string; href?: string },
): Promise<void> {
  if (!pushEnabled()) return;
  const devices = await prisma.pushSubscription.findMany({
    where: { workspaceId },
    take: MAX_DEVICES,
  });
  if (!devices.length) return;
  const workspace = await prisma.user.findUnique({
    where: { id: workspaceId },
    select: { ownerId: true, members: { select: { userId: true } } },
  });
  const people = new Set([
    workspaceId,
    workspace?.ownerId,
    ...(workspace?.members.map((member) => member.userId) ?? []),
  ]);
  const payload = JSON.stringify({
    title: data.title.slice(0, 120),
    body: (data.body ?? '').slice(0, 300),
    href: data.href ?? '/notifications',
  });
  const gone: string[] = [];
  await Promise.all(
    devices.map(async (device) => {
      if (!people.has(device.accountId)) return gone.push(device.id);
      try {
        await sendNotification(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          payload,
          {
            TTL: 3600,
            timeout: 5_000,
            vapidDetails: {
              subject: env.VAPID_SUBJECT!,
              publicKey: env.VAPID_PUBLIC_KEY!,
              privateKey: env.VAPID_PRIVATE_KEY!,
            },
          },
        );
      } catch (error) {
        if (
          error instanceof WebPushError &&
          (error.statusCode === 404 || error.statusCode === 410)
        ) {
          gone.push(device.id);
        } else {
          logger.warn({ event: 'push.failed', err: error });
        }
      }
    }),
  );
  if (gone.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: gone } } });
}
