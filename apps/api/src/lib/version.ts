import { readFileSync } from 'node:fs';
import path from 'node:path';

/** Which build is running, for /health and Settings. */

export function parseVersion(text: string): string {
  const commit = text.trim();
  return /^[0-9a-f]{7,40}$/.test(commit) ? commit : 'unknown';
}

// The same relative path from src/lib (development) and dist/lib (the image).
function read(name: string): string {
  try {
    return readFileSync(path.resolve(__dirname, '../..', name), 'utf8').trim();
  } catch {
    return '';
  }
}

export const version = {
  commit: parseVersion(read('VERSION')),
  /** Written by the Docker build. Null when run from a working copy. */
  builtAt: read('BUILT_AT') || null,
};
