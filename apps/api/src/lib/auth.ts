import type { NextFunction, Request, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { HttpError } from '../http/errors.js';
import { prisma, redis } from './infra.js';
import { keys } from './keys.js';
import { logger } from './logger.js';
import {
  atLeast,
  ROLE_DENIED,
  roleNeeded,
  SCOPE_DENIED,
  scopeCovers,
  scopeNeeded,
  type Role,
} from './roles.js';

const key = new TextEncoder().encode(env.SESSION_SECRET);
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const ISSUER = 'reachinbox-api';
const AUDIENCE = 'reachinbox-web';

export const sessionCookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_TTL_SECONDS * 1000,
};

/** `issuedAt` (ms) is when the person proved who they are. endSessions stops every session from before it. */
export async function issueSession(userId: string, issuedAt = Date.now()) {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(randomUUID())
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(issuedAt / 1000) // With milliseconds, so endSessions is exact.
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(key);
}

export const WORKSPACE_COOKIE = 'workspace';

/** This account's role in a workspace, or null when it has no access. */
export async function roleIn(accountId: string, workspaceId: string): Promise<Role | null> {
  if (workspaceId === accountId) return 'OWNER';
  const row = await prisma.user.findUnique({
    where: { id: workspaceId },
    select: { ownerId: true, members: { where: { userId: accountId }, select: { role: true } } },
  });
  if (!row) return null;
  if (row.ownerId === accountId) return 'OWNER';
  return row.members[0]?.role ?? null;
}

/** The chosen workspace, if this account owns it or is a member. Otherwise its own. */
async function activeWorkspace(
  accountId: string,
  chosen: unknown,
): Promise<{ id: string; role: Role }> {
  if (typeof chosen === 'string' && chosen !== accountId) {
    const role = await roleIn(accountId, chosen);
    if (role) return { id: chosen, role };
  }
  return { id: accountId, role: 'OWNER' };
}

/** Refuses a write the role may not make. The answer names no other rule. */
function roleAllows(req: Request, res: Response): boolean {
  const path = req.originalUrl.split('?')[0] ?? '/';
  if (atLeast(req.role!, roleNeeded(req.method, path))) return true;
  res.status(403).json({ error: ROLE_DENIED, code: 'ROLE_FORBIDDEN' });
  return false;
}

/** Refuses what the key's scope does not cover (#53). Runs after the role check. */
function keyScopeAllows(req: Request, res: Response): boolean {
  const path = req.originalUrl.split('?')[0] ?? '/';
  // The MCP envelope is not an action: each tool call is checked on its own API call.
  if (path === '/mcp' || path === '/mcp/') return true;
  const needed = scopeNeeded(req.method, path, req.body);
  if (needed === 'READ' || scopeCovers(req.keyScope!, needed)) return true;
  res.status(403).json({ error: SCOPE_DENIED[needed], code: 'KEY_SCOPE' });
  return false;
}

async function verifySession(token: string) {
  const { payload } = await jwtVerify(token, key, {
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithms: ['HS256'],
  });
  if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') {
    throw new Error('Session claims are incomplete');
  }
  return payload as typeof payload & { sub: string; jti: string };
}

async function sessionEnded(userId: string, jti: string, issuedAt: number): Promise<boolean> {
  const [revoked, floor] = await redis.mget(keys.revokedSession(jti), keys.sessionFloor(userId));
  return Boolean(revoked) || issuedAt <= Number(floor ?? 0);
}

/**
 * Checks the session or API key again. Call it after a slow call to another
 * server and before saving a login: access can end while the request waits.
 */
export async function assertStillAllowed(req: Request): Promise<void> {
  const ended = req.session
    ? await sessionEnded(req.accountId!, req.session.jti, req.session.issuedAt)
    : !(await prisma.apiKey.count({ where: { id: req.apiKeyId ?? '' } }));
  if (ended) throw new HttpError(401, 'Session expired');
}

/**
 * Stateless JWT sessions plus a Redis deny-list keyed by `jti`. Logout writes
 * the `jti` with a TTL equal to the token's remaining lifetime, so a copied
 * cookie stops working immediately and the deny-list cleans itself up.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.session;
  if (!token) return res.status(401).json({ error: 'Authentication required' });
  const expired = () => {
    res.clearCookie('session', { ...sessionCookieOptions, maxAge: undefined });
    return res.status(401).json({ error: 'Session expired' });
  };
  // A bad token is the only proof of a bad session. Nothing else signs a person out.
  const payload = await verifySession(token).catch(() => null);
  if (!payload) return expired();
  try {
    const issuedAt = payload.iat ?? 0;
    if (await sessionEnded(payload.sub, payload.jti, issuedAt)) return expired();
    const workspace = await activeWorkspace(payload.sub, req.cookies?.[WORKSPACE_COOKIE]);
    req.accountId = payload.sub;
    req.session = { jti: payload.jti, issuedAt };
    req.userId = workspace.id;
    req.role = workspace.role;
  } catch (error) {
    // Redis or the database did not answer: the session may well be fine.
    logger.error({ event: 'auth.check_failed', err: error });
    return res
      .status(503)
      .json({ error: 'SupMail is busy. Try again in a moment.', code: 'AUTH_UNAVAILABLE' });
  }
  if (roleAllows(req, res)) next();
}

export const API_KEY_PREFIX = 'ri_';
export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');
const KEY_USE_STEP_MS = 60_000;

/**
 * Accepts a session or an API key. Use it only for outreach data: a key must
 * never reach mailbox passwords, workspaces, other keys, or the operator tools.
 */
export async function requireAuthOrKey(req: Request, res: Response, next: NextFunction) {
  const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token) return requireAuth(req, res, next);
  try {
    const key = token.startsWith(API_KEY_PREFIX)
      ? await prisma.apiKey.findUnique({ where: { hash: hashApiKey(token) } })
      : null;
    // A key keeps the role its maker has now, so removing a member stops their keys.
    const role = key ? await roleIn(key.createdById, key.userId) : null;
    if (!key || !role) {
      return res.status(401).json({ error: 'This API key is not valid.' });
    }
    await prisma.apiKey.updateMany({
      where: {
        id: key.id,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(Date.now() - KEY_USE_STEP_MS) } }],
      },
      data: { lastUsedAt: new Date() },
    });
    req.accountId = key.createdById;
    req.userId = key.userId;
    req.role = role;
    req.viaApiKey = true;
    req.apiKeyId = key.id;
    req.keyScope = key.scope;
    if (roleAllows(req, res) && keyScopeAllows(req, res)) next();
  } catch (error) {
    next(error);
  }
}

/** MCP: an API key is required, never a browser session. */
export function requireApiKey(req: Request, res: Response, next: NextFunction) {
  if (!/^Bearer \S+$/i.test(req.get('authorization') ?? '')) {
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'Send an API key: Authorization: Bearer <key>.' });
  }
  return requireAuthOrKey(req, res, next);
}

/** Signs a person out everywhere, for example after a password reset. Returns the moment, in ms. */
export async function endSessions(userId: string): Promise<number> {
  const endedAt = Date.now();
  await redis.set(keys.sessionFloor(userId), String(endedAt / 1000), 'EX', SESSION_TTL_SECONDS);
  return endedAt;
}

export async function revokeSession(token: string | undefined): Promise<void> {
  if (!token) return;
  try {
    const payload = await verifySession(token);
    const ttl = Math.max(1, (payload.exp ?? 0) - Math.floor(Date.now() / 1000));
    await redis.set(keys.revokedSession(payload.jti), '1', 'EX', ttl);
  } catch {
    // An invalid or expired token needs no revocation.
  }
}
