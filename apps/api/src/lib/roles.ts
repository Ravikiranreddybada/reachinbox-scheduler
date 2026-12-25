/**
 * Workspace roles, from most to least power:
 *  - OWNER: created the workspace (or it is their personal one). Can do everything.
 *  - ADMIN: everything except renaming the workspace; can add and remove members
 *    below OWNER.
 *  - MEMBER: day-to-day work (campaigns, leads, inbox, mailboxes). Cannot manage
 *    members, API keys, webhooks or workspace settings.
 *  - VIEWER: reads only. Cannot send, change data or change settings.
 *
 * Every rule lives here so one test can check all of them.
 */
export type Role = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

const RANK: Record<Role, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };
export const atLeast = (role: Role, needed: Role) => RANK[role] >= RANK[needed];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Writes that need more than MEMBER, by path prefix. */
const ADMIN_PREFIXES = ['/api/api-keys', '/api/webhooks', '/api/ai/key'];

/**
 * Routes that check the role themselves, because they act on a workspace named
 * in the path (not the active one) or mix personal and shared changes.
 */
const SELF_CHECKED = ['/api/workspaces', '/api/account'];

/** Writes that change nothing anyone else relies on, so every role may make them. */
const ANY_ROLE_WRITES = new Set([
  'POST /api/notifications/read',
  // Push is per browser and per person: it changes nothing shared.
  'POST /api/push',
  'DELETE /api/push',
]);

/** The least role a request needs. Paths are without the query string. */
export function roleNeeded(method: string, path: string): Role {
  const verb = method.toUpperCase();
  const clean = path.replace(/\/+$/, '') || '/';
  if (READ_METHODS.has(verb)) return 'VIEWER';
  if (!clean.startsWith('/api/')) return 'VIEWER';
  if (ANY_ROLE_WRITES.has(`${verb} ${clean}`)) return 'VIEWER';
  if (SELF_CHECKED.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`))) {
    return 'VIEWER';
  }
  if (ADMIN_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`))) {
    return 'ADMIN';
  }
  return 'MEMBER';
}

export const ROLE_DENIED = 'Your role in this workspace does not allow this.';
