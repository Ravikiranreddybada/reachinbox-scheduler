import type { KnowledgeKind } from '@prisma/client';
import { prisma } from '../lib/infra.js';

export interface KnowledgeHit {
  id: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  rank: number;
}

/** Words too common to say what a question is about. */
const STOP = new Set(
  'the a an and or but if of to in on at for with from by is are was were be been it this that these those you your we our us i me my can could would should will do does did have has had not no yes please thanks thank hi hello dear just also about what when where which who how why there their them they any some more most very'.split(
    ' ',
  ),
);

/**
 * Turns free text into an OR query of its words, so a question finds an entry
 * that shares any of them; the rank puts entries that share more words first.
 * Only letters and digits reach to_tsquery, so the text cannot break the query.
 */
export function anyWordQuery(text: string, maxWords = 30): string {
  const words = new Set<string>();
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    if (!STOP.has(word)) words.add(word);
    if (words.size >= maxWords) break;
  }
  return [...words].join(' | ');
}

/** The entries that best match the text. Empty when no word matches. */
export async function searchKnowledge(
  userId: string,
  text: string,
  limit = 5,
): Promise<KnowledgeHit[]> {
  const query = anyWordQuery(text);
  if (!query) return [];
  return prisma.$queryRaw<KnowledgeHit[]>`
    SELECT id, kind, title, body,
      ts_rank(to_tsvector('english', title || ' ' || body), to_tsquery('english', ${query}))::float AS rank
    FROM "KnowledgeEntry"
    WHERE "userId" = ${userId}
      AND to_tsvector('english', title || ' ' || body) @@ to_tsquery('english', ${query})
    ORDER BY rank DESC, "updatedAt" DESC
    LIMIT ${limit}`;
}
