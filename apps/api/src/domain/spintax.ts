import { createHash } from 'node:crypto';

const VARIABLE = /\{\{[^{}]*\}\}/g;
const CHOICE = /\{([^{}]*\|[^{}]*)\}/;
const MAX_CHOICES = 200;

/**
 * Picks one wording from each {a|b|c}. Runs before variables are filled, so
 * text from a lead can never add a choice. {{name|fallback}} is not a choice.
 * The seed makes the pick stable: a second render gives the same text.
 */
export function spin(template: string, seed: string): string {
  const variables: string[] = [];
  let text = template.replaceAll('\0', '').replace(VARIABLE, (match) => {
    variables.push(match);
    return `\0${variables.length - 1}\0`;
  });
  // The innermost group goes first, so groups can be nested.
  for (let index = 0; index < MAX_CHOICES && CHOICE.test(text); index += 1) {
    text = text.replace(CHOICE, (_match, body: string) => {
      const options = body.split('|');
      const pick = createHash('sha256').update(`${seed}:${index}`).digest().readUInt32BE(0);
      return options[pick % options.length]!;
    });
  }
  return text.replace(/\0(\d+)\0/g, (_match, index: string) => variables[Number(index)]!);
}
