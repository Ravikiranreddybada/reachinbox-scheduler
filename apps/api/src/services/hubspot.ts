import { decryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { enqueueTasks } from '../queues/taskQueue.js';
import { isOpportunityTag } from '../domain/replyIntent.js';
import type { AccountSettings } from './accountSettings.js';

/**
 * HubSpot sync (E11) with the workspace's own private app. Each lead to send is
 * a HubspotSync row (PENDING) first; the task queue sends it, and PENDING rows
 * are queued again when the worker starts.
 */
export const HUBSPOT_API = 'https://api.hubapi.com';
const TIMEOUT_MS = 10_000;
export const MAX_SYNC_LEADS = 2_000;

/** A HubSpot answer that a retry will not fix (bad token, bad data). */
export class HubspotRefused extends Error {}

async function call(token: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`${HUBSPOT_API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...init.headers,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (response.ok) return body;
  const message =
    typeof body.message === 'string'
      ? body.message.slice(0, 300)
      : `HubSpot answered ${response.status}.`;
  // 429 and 5xx pass; anything else is the token or the data.
  if (response.status === 429 || response.status >= 500) throw new Error(message);
  throw new HubspotRefused(message);
}

/** Checks a private app token with HubSpot before it is stored. Returns the portal ID. */
export async function checkHubspotToken(token: string): Promise<number | null> {
  const details = await call(token, '/account-info/v3/details');
  return typeof details.portalId === 'number' ? details.portalId : null;
}

/** Marks the leads PENDING (again, if they were sent before) and queues one task each. */
export async function queueHubspotSync(userId: string, leadIds: string[]): Promise<number> {
  const ids = [...new Set(leadIds)].slice(0, MAX_SYNC_LEADS);
  if (!ids.length) return 0;
  const leads = await prisma.lead.findMany({
    where: { id: { in: ids }, userId },
    select: { id: true },
  });
  const owned = leads.map((lead) => lead.id);
  await prisma.$transaction([
    prisma.hubspotSync.updateMany({
      where: { userId, leadId: { in: owned } },
      data: { status: 'PENDING', error: null },
    }),
    prisma.hubspotSync.createMany({
      data: owned.map((leadId) => ({ userId, leadId })),
      skipDuplicates: true,
    }),
  ]);
  const rows = await prisma.hubspotSync.findMany({
    where: { userId, leadId: { in: owned }, status: 'PENDING' },
    select: { id: true, updatedAt: true },
  });
  await enqueueTasks(
    rows.map((row) => ({
      id: `hubspot:${row.id}:${row.updatedAt.getTime()}`,
      data: { kind: 'hubspotSync' as const, syncId: row.id },
    })),
  );
  return rows.length;
}

/** An interested conversation sends its lead, when the workspace turned that on. */
export async function hubspotFromTag(
  userId: string,
  threadId: string,
  tag: string | null | undefined,
  settings: AccountSettings,
): Promise<void> {
  if (!tag || !isOpportunityTag(tag, settings.positiveTags)) return;
  const [connection, thread] = await Promise.all([
    prisma.hubspotConnection.findUnique({ where: { userId }, select: { syncInterested: true } }),
    prisma.thread.findFirst({ where: { id: threadId, userId }, select: { leadId: true } }),
  ]);
  if (!connection?.syncInterested || !thread?.leadId) return;
  await queueHubspotSync(userId, [thread.leadId]);
}

/** Creates or updates the lead as a HubSpot contact, matched by email. */
export async function runHubspotSync(syncId: string): Promise<void> {
  const row = await prisma.hubspotSync.findUnique({
    where: { id: syncId },
    include: { lead: true },
  });
  if (!row || row.status !== 'PENDING') return;
  const connection = await prisma.hubspotConnection.findUnique({ where: { userId: row.userId } });
  if (!connection) {
    await prisma.hubspotSync.update({
      where: { id: row.id },
      data: { status: 'FAILED', error: 'HubSpot is not connected.' },
    });
    return;
  }
  const { lead } = row;
  const properties = Object.fromEntries(
    Object.entries({
      email: lead.email,
      firstname: lead.firstName,
      lastname: lead.lastName,
      company: lead.company,
      jobtitle: lead.title,
      phone: lead.phone,
      website: lead.website,
    }).filter(([, value]) => value),
  );
  try {
    const result = await call(
      decryptSecret(connection.token),
      '/crm/v3/objects/contacts/batch/upsert',
      {
        method: 'POST',
        body: JSON.stringify({ inputs: [{ idProperty: 'email', id: lead.email, properties }] }),
      },
    );
    const contact = (result.results as Array<{ id?: string }> | undefined)?.[0];
    await prisma.hubspotSync.update({
      where: { id: row.id },
      data: { status: 'DONE', contactId: contact?.id ?? null, error: null },
    });
  } catch (error) {
    if (!(error instanceof HubspotRefused)) throw error;
    await prisma.hubspotSync.update({
      where: { id: row.id },
      data: { status: 'FAILED', error: error.message },
    });
  }
}

/** After the last retry of a passing error, the row says why it stopped. */
export async function hubspotGaveUp(syncId: string, error: unknown): Promise<void> {
  await prisma.hubspotSync
    .updateMany({
      where: { id: syncId, status: 'PENDING' },
      data: {
        status: 'FAILED',
        error: error instanceof Error ? error.message.slice(0, 300) : 'HubSpot did not answer.',
      },
    })
    .catch((failure) => logger.warn({ event: 'hubspot.mark_failed', err: failure }));
}

/** PENDING rows lost from Redis get their task again. */
export async function recoverHubspot(): Promise<number> {
  const rows = await prisma.hubspotSync.findMany({
    where: { status: 'PENDING' },
    select: { id: true, updatedAt: true },
  });
  await enqueueTasks(
    rows.map((row) => ({
      id: `hubspot:${row.id}:${row.updatedAt.getTime()}`,
      data: { kind: 'hubspotSync' as const, syncId: row.id },
    })),
  );
  return rows.length;
}
