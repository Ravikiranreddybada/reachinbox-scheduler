import { parseCsv } from '../domain/csv.js';
import {
  blockEntry,
  mappingProblem,
  MAX_ROWS,
  readReason,
  readRow,
  suggestMapping,
  type Kind,
  type Mapping,
} from '../domain/moveIn.js';
import { HttpError } from '../http/errors.js';
import { prisma } from '../lib/infra.js';
import { addToList, importLeads, leadFields } from './leads.js';
import { suppressRecipient } from './suppressions.js';

/** Reads the file and guesses the mapping. Changes nothing. */
export function previewFile(kind: Kind, csv: string) {
  const { headers, rows } = parseCsv(csv);
  if (!headers.length || !rows.length) throw new HttpError(400, 'The file has no rows.');
  return {
    headers,
    rowCount: rows.length,
    tooMany: rows.length > MAX_ROWS,
    mapping: suggestMapping(kind, headers),
    sample: rows.slice(0, 5),
  };
}

export interface MoveInResult {
  kind: Kind;
  /** Rows read from the file. */
  rows: number;
  /** New leads, suppressions or blocked entries. */
  added: number;
  /** Leads that existed and were updated, or entries already there. */
  existing: number;
  invalid: Array<{ row: number; reason: string }>;
  /** Rows that were not valid, beyond the ones listed. */
  moreInvalid: number;
  listName?: string;
}

const MAX_INVALID_SHOWN = 20;

/** Brings a file in through the same services the app uses, so every rule still applies. */
export async function runMoveIn(
  workspaceId: string,
  input: { kind: Kind; csv: string; mapping: Mapping; listName?: string },
): Promise<MoveInResult> {
  const problem = mappingProblem(input.kind, input.mapping);
  if (problem) throw new HttpError(400, problem);
  const { rows } = parseCsv(input.csv);
  if (!rows.length) throw new HttpError(400, 'The file has no rows.');
  if (rows.length > MAX_ROWS) {
    throw new HttpError(400, `Up to ${MAX_ROWS} rows at a time. Split the file and run it again.`);
  }
  const result: MoveInResult = {
    kind: input.kind,
    rows: rows.length,
    added: 0,
    existing: 0,
    invalid: [],
    moreInvalid: 0,
  };
  const reject = (row: number, reason: string) => {
    if (result.invalid.length < MAX_INVALID_SHOWN) result.invalid.push({ row, reason });
  };
  let invalidCount = 0;

  if (input.kind === 'leads') {
    const good: unknown[] = [];
    rows.forEach((row, index) => {
      const parsed = leadFields.safeParse(readRow('leads', input.mapping, row));
      if (parsed.success) good.push(parsed.data);
      else {
        invalidCount += 1;
        reject(index + 2, 'Not a valid email address');
      }
    });
    const imported = await importLeads(workspaceId, good);
    result.added = imported.created;
    result.existing = imported.updated;
    if (input.listName) {
      const name = input.listName.trim().slice(0, 120);
      const list =
        (await prisma.leadList.findFirst({ where: { userId: workspaceId, name } })) ??
        (await prisma.leadList.create({ data: { userId: workspaceId, name } }));
      await addToList(workspaceId, list.id, imported.leadIds);
      result.listName = list.name;
    }
  } else if (input.kind === 'suppressions') {
    const seen = new Set<string>();
    const entries: Array<{ email: string; reason: ReturnType<typeof readReason>; note?: string }> =
      [];
    rows.forEach((row, index) => {
      const read = readRow('suppressions', input.mapping, row);
      const email = String(read.email ?? '').toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        invalidCount += 1;
        return reject(index + 2, 'Not a valid email address');
      }
      if (seen.has(email)) return;
      seen.add(email);
      entries.push({
        email,
        reason: readReason(read.reason as string | undefined),
        ...(read.note ? { note: String(read.note).slice(0, 500) } : {}),
      });
    });
    const already = new Set(
      (
        await prisma.suppression.findMany({
          where: { userId: workspaceId, email: { in: entries.map((entry) => entry.email) } },
          select: { email: true },
        })
      ).map((row) => row.email),
    );
    for (const entry of entries) {
      await suppressRecipient(workspaceId, entry.email, entry.reason, entry.note);
    }
    result.existing = already.size;
    result.added = entries.length - already.size;
  } else {
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      const entry = blockEntry(String(readRow('blocklist', input.mapping, row).value ?? ''));
      if (!entry) {
        invalidCount += 1;
        return reject(index + 2, 'Not a domain or an email address');
      }
      seen.add(entry);
    });
    const domains = [...seen].filter((entry) => !entry.includes('@'));
    const emails = [...seen].filter((entry) => entry.includes('@'));
    const [knownDomains, knownEmails] = await Promise.all([
      prisma.blockedDomain.findMany({
        where: { userId: workspaceId, domain: { in: domains } },
        select: { domain: true },
      }),
      prisma.suppression.findMany({
        where: { userId: workspaceId, email: { in: emails } },
        select: { email: true },
      }),
    ]);
    await prisma.blockedDomain.createMany({
      data: domains.map((domain) => ({ userId: workspaceId, domain })),
      skipDuplicates: true,
    });
    for (const email of emails) await suppressRecipient(workspaceId, email, 'MANUAL');
    result.existing = knownDomains.length + knownEmails.length;
    result.added = seen.size - result.existing;
  }
  // The shown list is capped; the number is not.
  result.moreInvalid = Math.max(0, invalidCount - result.invalid.length);
  return result;
}
