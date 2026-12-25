import { env } from '../config/env.js';
import { decryptSecret } from '../lib/crypto.js';
import { prisma, redis } from '../lib/infra.js';
import { keys } from '../lib/keys.js';
import { logger } from '../lib/logger.js';
import type { QuotaScope } from './deliveryGate.js';

export interface QuotaAlert {
  userId: string;
  senderEmail: string;
  campaignId: string;
  scope: QuotaScope;
  limit: number;
  window: number;
  resumesAt: number;
}

const scopeLabel: Record<QuotaScope, string> = {
  sender: 'sender',
  campaign: 'campaign',
  tenant: 'workspace-wide',
  global: 'global',
};

/**
 * Sends at most one Slack alert per tenant, scope, subject, and UTC hour.
 * `SET NX` is the dedupe gate across every worker replica; the key is
 * released on failure so a later job in the same hour can retry the alert.
 * Called fire-and-forget: Slack latency must never hold a delivery slot.
 */
export async function notifyQuotaReached(alert: QuotaAlert): Promise<void> {
  const subject =
    alert.scope === 'sender'
      ? alert.senderEmail
      : alert.scope === 'campaign'
        ? alert.campaignId
        : 'all'; // tenant and global share one alert subject per scope
  const onceKey = keys.quotaAlert(alert.userId, alert.scope, subject, alert.window);
  if (!(await redis.set(onceKey, '1', 'EX', 2 * 3600, 'NX'))) return;

  try {
    const connection = await prisma.slackConnection.findUnique({
      where: { userId: alert.userId },
      select: { webhookUrl: true },
    });
    if (!connection) {
      // Not connected: do not spend this hour's alert, so connecting later still alerts.
      await redis.del(onceKey).catch(() => undefined);
      return;
    }
    const resumes = new Date(alert.resumesAt).toISOString().replace('.000Z', 'Z');
    const response = await fetch(decryptSecret(connection.webhookUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({
        text: `:hourglass_flowing_sand: ${alert.senderEmail} reached the ${scopeLabel[alert.scope]} hourly limit of ${alert.limit}. Queued emails are kept and resume at ${resumes}.`,
      }),
    });
    if (!response.ok) throw new Error(`Slack webhook returned ${response.status}`);
    logger.info({ event: 'slack.quota_alert_sent', userId: alert.userId, scope: alert.scope });
  } catch (error) {
    await redis.del(onceKey).catch(() => undefined);
    throw error;
  }
}

const slackText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * L28: tells the workspace's Slack that a known lead is on its website. At most
 * one alert per lead and site every VISITOR_ALERT_HOURS (`SET NX` across every
 * API replica). The key is released when nothing was posted, so a later visit
 * can still alert. Called fire-and-forget from the visit beacon.
 */
export async function alertKnownVisitor(visit: {
  userId: string;
  siteId: string;
  domain: string;
  path: string;
  lead: { id: string; email: string; firstName: string; lastName: string; company: string };
}): Promise<boolean> {
  const onceKey = keys.visitorAlert(visit.userId, visit.siteId, visit.lead.id);
  if (!(await redis.set(onceKey, '1', 'EX', env.VISITOR_ALERT_HOURS * 3600, 'NX'))) return false;
  try {
    const connection = await prisma.slackConnection.findUnique({
      where: { userId: visit.userId },
      select: { webhookUrl: true },
    });
    if (!connection) {
      await redis.del(onceKey).catch(() => undefined);
      return false;
    }
    const { lead } = visit;
    const name = `${lead.firstName} ${lead.lastName}`.trim() || lead.email;
    const who = [lead.email !== name ? lead.email : '', lead.company].filter(Boolean).join(', ');
    const page = `${visit.domain}${visit.path.startsWith('/') ? visit.path : `/${visit.path}`}`;
    const response = await fetch(decryptSecret(connection.webhookUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5_000),
      body: JSON.stringify({
        text: `:eyes: ${slackText(name)}${who ? ` (${slackText(who)})` : ''} is on ${slackText(page.slice(0, 300))}`,
      }),
    });
    if (!response.ok) throw new Error(`Slack webhook returned ${response.status}`);
    logger.info({ event: 'slack.visitor_alert_sent', userId: visit.userId });
    return true;
  } catch (error) {
    await redis.del(onceKey).catch(() => undefined);
    throw error;
  }
}
