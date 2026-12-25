/** What a rewrite may change. "grammar" fixes spelling and grammar only. */
export const REWRITE_MODES = {
  grammar: 'Fix spelling, grammar and punctuation only. Keep the words, tone and length.',
  friendly: 'Make the tone warmer and more friendly. Keep the meaning and the facts.',
  formal: 'Make the tone more formal and polite. Keep the meaning and the facts.',
  shorter: 'Make it shorter and clearer. Keep every fact, question and link.',
} as const;

/** The {{variables}} and link targets in a text, so a rewrite can be checked to keep them. */
export function keptParts(html: string): string[] {
  const variables = html.match(/\{\{\s*[\w.]+\s*\}\}|\{%[^%]*%\}/g) ?? [];
  const links = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]!);
  return [...variables.map((item) => item.replace(/\s+/g, '')), ...links].sort();
}
