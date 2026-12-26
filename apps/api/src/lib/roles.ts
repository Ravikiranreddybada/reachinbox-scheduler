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
const ADMIN_PREFIXES = [
  '/api/api-keys',
  '/api/webhooks',
  '/api/ai/key',
  '/api/ai/reply-drafts',
  '/api/hubspot',
];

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

/**
 * API key scopes (#53). READ: reads only. WRITE: changes, but nothing that
 * sends email. SEND: everything the creator's role allows. A key never has more
 * power than its creator's current role: both checks must pass.
 */
export type KeyScope = 'READ' | 'WRITE' | 'SEND';

/**
 * Writes that send email or can start it. Adding or moving leads into a
 * campaign is here because a running campaign emails them.
 */
const SEND_ROUTES = [
  /^\/api\/campaigns\/[^/]+\/(launch|resume|test)$/,
  /^\/api\/campaigns\/[^/]+\/leads(\/move)?$/,
  /^\/api\/threads\/[^/]+\/reply$/,
  /^\/api\/reply-drafts\/[^/]+\/approve$/,
];

export function sendsEmail(method: string, path: string, body?: unknown): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  const clean = path.replace(/\/+$/, '');
  if (clean === '/api/campaigns/bulk') {
    return (body as { action?: unknown } | undefined)?.action === 'resume';
  }
  return SEND_ROUTES.some((pattern) => pattern.test(clean));
}

/** The least scope a request needs. */
export function scopeNeeded(method: string, path: string, body?: unknown): KeyScope {
  if (READ_METHODS.has(method.toUpperCase())) return 'READ';
  return sendsEmail(method, path, body) ? 'SEND' : 'WRITE';
}

const SCOPE_RANK: Record<KeyScope, number> = { READ: 0, WRITE: 1, SEND: 2 };
export const scopeCovers = (scope: KeyScope, needed: KeyScope) =>
  SCOPE_RANK[scope] >= SCOPE_RANK[needed];

export const SCOPE_DENIED: Record<Exclude<KeyScope, 'READ'>, string> = {
  WRITE: 'This API key is read only.',
  SEND: 'This API key cannot send email. Use a key with send rights.',
};
