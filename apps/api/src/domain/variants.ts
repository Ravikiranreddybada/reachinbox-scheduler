import { createHash } from 'node:crypto';

export interface VariantStats {
  id: string;
  sent: number;
  /** Replies, opens, or clicks, depending on the chosen metric. */
  wins: number;
}

/** Each variant needs this many sends before a winner may be picked. */
export const MIN_SAMPLE = 30;

/**
 * Stable split: the same lead and step always get the same variant, so a retry
 * cannot switch content. With auto-optimize on, the best variant takes over
 * once every variant has enough sends.
 */
export function chooseVariant<T extends { id: string }>(
  variants: T[],
  seed: string,
  stats?: VariantStats[],
): T | undefined {
  if (variants.length < 2) return variants[0];
  if (stats) {
    const rows = variants.map((variant) => stats.find((row) => row.id === variant.id));
    if (rows.every((row) => row && row.sent >= MIN_SAMPLE)) {
      const best = [...(rows as VariantStats[])].sort(
        (a, b) => b.wins / b.sent - a.wins / a.sent,
      )[0]!;
      return variants.find((variant) => variant.id === best.id);
    }
  }
  const bucket = createHash('sha256').update(seed).digest().readUInt32BE(0) % variants.length;
  return variants[bucket];
}
