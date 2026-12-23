import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { HttpError } from '../http/errors.js';
import { prisma } from '../lib/infra.js';

const text = (max = 200) => z.string().trim().max(max).default('');
export const leadFields = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  firstName: text(),
  lastName: text(),
  company: text(),
  title: text(),
  location: text(),
  phone: text(60),
  website: text(500),
  linkedin: text(500),
  custom: z
    .record(z.string().max(60), z.string().max(1000))
    .refine((value) => Object.keys(value).length <= 30, 'Up to 30 custom columns')
    .default({}),
});
export type LeadInput = z.infer<typeof leadFields>;

export const MAX_IMPORT = 5000;

export const leadFilters = z.object({
  q: z.string().trim().max(200).optional(),
  listId: z.string().cuid().optional(),
  name: z.string().trim().max(200).optional(),
  title: z.string().trim().max(200).optional(),
  company: z.string().trim().max(200).optional(),
  location: z.string().trim().max(200).optional(),
  domain: z.string().trim().max(200).optional(),
  hasLinkedin: z.enum(['true', 'false']).optional(),
  contacted: z.enum(['true', 'false']).optional(),
});

/** Comma-separated words in one filter mean "any of these". */
const anyOf = (field: 'title' | 'company' | 'location', value?: string) =>
  value
    ? [
        {
          OR: value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => ({ [field]: { contains: part, mode: 'insensitive' as const } })),
        },
      ]
    : [];

export function leadWhere(
  userId: string,
  filters: z.infer<typeof leadFilters>,
): Prisma.LeadWhereInput {
  const like = (value: string) => ({ contains: value, mode: 'insensitive' as const });
  return {
    userId,
    ...(filters.listId ? { lists: { some: { listId: filters.listId } } } : {}),
    AND: [
      ...(filters.q ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => ({
          OR: (['email', 'firstName', 'lastName', 'company', 'title', 'location'] as const).map(
            (field) => ({ [field]: like(word) }),
          ),
        })),
      ...(filters.name ?? '')
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => ({ OR: [{ firstName: like(word) }, { lastName: like(word) }] })),
      ...anyOf('title', filters.title),
      ...anyOf('company', filters.company),
      ...anyOf('location', filters.location),
      ...(filters.domain
        ? [{ email: { endsWith: `@${filters.domain.replace(/^@/, '').toLowerCase()}` } }]
        : []),
      ...(filters.hasLinkedin
        ? [{ linkedin: filters.hasLinkedin === 'true' ? { not: '' } : { equals: '' } }]
        : []),
      ...(filters.contacted
        ? [
            {
              campaigns:
                filters.contacted === 'true'
                  ? { some: { lastContactedAt: { not: null } } }
                  : { none: { lastContactedAt: { not: null } } },
            },
          ]
        : []),
    ],
  };
}

export interface ImportResult {
  leadIds: string[];
  created: number;
  updated: number;
  skipped: number;
}

/**
 * Adds or updates leads by address. A blank cell never wipes a stored value,
 * so importing a smaller file does not remove data. Bad rows are counted, and
 * they do not stop the import.
 */
export async function importLeads(userId: string, rows: unknown[]): Promise<ImportResult> {
  if (rows.length > MAX_IMPORT) {
    throw new HttpError(413, `Import up to ${MAX_IMPORT} leads at a time.`);
  }
  const unique = new Map<string, LeadInput>();
  for (const row of rows) {
    const parsed = leadFields.safeParse(row);
    if (parsed.success) unique.set(parsed.data.email, parsed.data);
  }
  const leads = [...unique.values()];
  if (!leads.length) return { leadIds: [], created: 0, updated: 0, skipped: rows.length };

  const emails = leads.map((lead) => lead.email);
  const known = await prisma.lead.findMany({
    where: { userId, email: { in: emails } },
    select: { email: true },
  });
  const knownEmails = new Set(known.map((row) => row.email));
  const values = leads.map(
    (
      lead,
    ) => Prisma.sql`(gen_random_uuid()::text, ${lead.email}, ${lead.firstName}, ${lead.lastName},
      ${lead.company}, ${lead.title}, ${lead.location}, ${lead.phone}, ${lead.website},
      ${lead.linkedin}, ${JSON.stringify(lead.custom)}::jsonb)`,
  );
  // One statement instead of thousands of upserts.
  for (let i = 0; i < values.length; i += 500) {
    await prisma.$executeRaw`
      INSERT INTO "Lead" ("id", "userId", "email", "firstName", "lastName", "company", "title",
        "location", "phone", "website", "linkedin", "custom")
      SELECT 'c' || substr(replace(v.id, '-', ''), 1, 24), ${userId}, v.email, v.first_name,
        v.last_name, v.company, v.title, v.location, v.phone, v.website, v.linkedin, v.custom
      FROM (VALUES ${Prisma.join(values.slice(i, i + 500))})
        AS v(id, email, first_name, last_name, company, title, location, phone, website, linkedin, custom)
      ON CONFLICT ("userId", "email") DO UPDATE SET
        "firstName" = COALESCE(NULLIF(EXCLUDED."firstName", ''), "Lead"."firstName"),
        "lastName" = COALESCE(NULLIF(EXCLUDED."lastName", ''), "Lead"."lastName"),
        "company" = COALESCE(NULLIF(EXCLUDED."company", ''), "Lead"."company"),
        "title" = COALESCE(NULLIF(EXCLUDED."title", ''), "Lead"."title"),
        "location" = COALESCE(NULLIF(EXCLUDED."location", ''), "Lead"."location"),
        "phone" = COALESCE(NULLIF(EXCLUDED."phone", ''), "Lead"."phone"),
        "website" = COALESCE(NULLIF(EXCLUDED."website", ''), "Lead"."website"),
        "linkedin" = COALESCE(NULLIF(EXCLUDED."linkedin", ''), "Lead"."linkedin"),
        "custom" = "Lead"."custom" || EXCLUDED."custom"`;
  }
  const stored = await prisma.lead.findMany({
    where: { userId, email: { in: emails } },
    select: { id: true },
  });
  return {
    leadIds: stored.map((row) => row.id),
    created: leads.length - knownEmails.size,
    updated: knownEmails.size,
    skipped: rows.length - leads.length,
  };
}

export async function addToList(userId: string, listId: string, leadIds: string[]) {
  const [list, owned] = await Promise.all([
    prisma.leadList.count({ where: { id: listId, userId } }),
    prisma.lead.findMany({ where: { id: { in: leadIds }, userId }, select: { id: true } }),
  ]);
  if (!list) throw new HttpError(404, 'Lead list not found');
  const { count } = await prisma.leadListMember.createMany({
    data: owned.map((lead) => ({ listId, leadId: lead.id })),
    skipDuplicates: true,
  });
  await prisma.leadList.update({ where: { id: listId }, data: { updatedAt: new Date() } });
  return count;
}
