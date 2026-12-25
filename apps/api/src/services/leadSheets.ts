import type { LeadSheet } from '@prisma/client';
import { env } from '../config/env.js';
import { parseCsv, toLeadRows } from '../domain/csv.js';
import { parseSheetLink } from '../domain/sheetLink.js';
import { HttpError } from '../http/errors.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { fetchPage } from '../lib/safeHttp.js';
import { enqueueTasks } from '../queues/taskQueue.js';
import { addToList, importLeads, MAX_IMPORT } from './leads.js';

const HOUR_MS = 3_600_000;

export function checkRefreshHours(hours: number | null | undefined): number | null {
  if (hours == null) return null;
  if (hours < env.SHEET_REFRESH_MIN_HOURS) {
    throw new HttpError(422, `Refresh every ${env.SHEET_REFRESH_MIN_HOURS} hours or more.`);
  }
  return hours;
}

export function sheetLink(url: string) {
  const link = parseSheetLink(url);
  if (!link) {
    throw new HttpError(
      422,
      'Paste the share link of a Google Sheet (docs.google.com/spreadsheets/…).',
    );
  }
  return link;
}

/** Plans the next timed refresh. The job ID holds the due time, so a stale job knows it is stale. */
export async function scheduleRefresh(
  sheet: Pick<LeadSheet, 'id' | 'refreshHours'>,
  now = Date.now(),
) {
  if (!sheet.refreshHours) {
    await prisma.leadSheet.update({ where: { id: sheet.id }, data: { nextRefreshAt: null } });
    return;
  }
  const due = now + sheet.refreshHours * HOUR_MS;
  await prisma.leadSheet.update({
    where: { id: sheet.id },
    data: { nextRefreshAt: new Date(due) },
  });
  await enqueueTasks([
    {
      id: `sheet:${sheet.id}:${due}`,
      data: { kind: 'sheetSync', sheetId: sheet.id, due },
      delay: due - now,
    },
  ]);
}

/** Queues a refresh now, outside the timed ones. */
export const refreshNow = (sheetId: string) =>
  enqueueTasks([
    { id: `sheet-now:${sheetId}:${Date.now()}`, data: { kind: 'sheetSync', sheetId } },
  ]);

/**
 * Reads the sheet and adds or updates its leads. A refresh never deletes a
 * lead and never blanks a stored value (importLeads). A timed run plans the next.
 */
export async function syncSheet(sheetId: string, due?: number): Promise<void> {
  const sheet = await prisma.leadSheet.findUnique({ where: { id: sheetId } });
  if (!sheet) return;
  // A timed job whose time was replaced (new interval, or turned off) does nothing.
  if (due !== undefined && sheet.nextRefreshAt?.getTime() !== due) return;
  await prisma.leadSheet.update({ where: { id: sheet.id }, data: { lastStatus: 'running' } });
  const finish = async (data: Partial<LeadSheet>) => {
    await prisma.leadSheet.update({
      where: { id: sheet.id },
      data: { lastRunAt: new Date(), lastError: '', ...data },
    });
    if (due !== undefined) await scheduleRefresh(sheet);
  };
  try {
    const { csvUrl } = sheetLink(sheet.url);
    const page = await fetchPage(
      csvUrl,
      /^(text\/csv|text\/plain|application\/octet-stream)/i,
    ).catch((error: Error) => {
      throw new Error(
        /text\/html/.test(error.message)
          ? 'Google asked for a sign-in. Share the sheet as "Anyone with the link can view".'
          : error.message,
      );
    });
    if (page.status >= 400) {
      throw new Error(
        page.status === 404
          ? 'The sheet was not found.'
          : `Google answered with status ${page.status}.`,
      );
    }
    const { headers, rows } = parseCsv(page.text);
    if (rows.length > MAX_IMPORT) throw new Error(`The sheet has more than ${MAX_IMPORT} rows.`);
    const result = await importLeads(sheet.userId, toLeadRows(headers, rows));
    if (sheet.listId && result.leadIds.length) {
      await addToList(sheet.userId, sheet.listId, result.leadIds);
    }
    await finish({
      lastStatus: 'ok',
      lastAdded: result.created,
      lastUpdated: result.updated,
      lastSkipped: result.skipped,
    });
  } catch (error) {
    logger.warn({ event: 'sheet.sync_failed', sheetId, err: error });
    await finish({
      lastStatus: 'failed',
      lastError:
        error instanceof Error ? error.message.slice(0, 500) : 'The sheet could not be read.',
    });
  }
}

/** Puts every timed refresh back in the queue from PostgreSQL. Same job IDs, so nothing doubles. */
export async function ensureSheetJobs(now = Date.now()): Promise<number> {
  const sheets = await prisma.leadSheet.findMany({
    where: { refreshHours: { not: null }, nextRefreshAt: { not: null } },
    select: { id: true, nextRefreshAt: true },
  });
  await enqueueTasks(
    sheets.map((sheet) => {
      const due = sheet.nextRefreshAt!.getTime();
      return {
        id: `sheet:${sheet.id}:${due}`,
        data: { kind: 'sheetSync' as const, sheetId: sheet.id, due },
        delay: Math.max(0, due - now),
      };
    }),
  );
  return sheets.length;
}
