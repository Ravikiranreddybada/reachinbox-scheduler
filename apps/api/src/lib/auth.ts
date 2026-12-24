import type { NextFunction, Request, Response } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma, redis } from './infra.js';
import { keys } from './keys.js';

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

export async function issueSession(userId: string) {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(randomUUID())
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(Date.now() / 1000) // With milliseconds, so endSessions is exact.
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(key);
}

export const WORKSPACE_COOKIE = 'workspace';

/** The chosen workspace, if this account owns it or is a member. Otherwise its own. */
async function activeWorkspace(accountId: string, chosen: unknown): Promise<string> {
  if (typeof chosen !== 'string' || chosen === accountId) return accountId;
  const allowed = await prisma.user.count({
    where: {
      id: chosen,
      OR: [{ ownerId: accountId }, { members: { some: { userId: accountId } } }],
    },
  });
  return allowed ? chosen : accountId;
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

/**
 * Stateless JWT sessions plus a Redis deny-list keyed by `jti`. Logout writes
 * the `jti` with a TTL equal to the token's remaining lifetime, so a copied
 * cookie stops working immediately and the deny-list cleans itself up.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.session;
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    const payload = await verifySession(token);
    const [revoked, floor] = await redis.mget(
      keys.revokedSession(payload.jti),
      keys.sessionFloor(payload.sub),
    );
    if (revoked || (payload.iat ?? 0) <= Number(floor ?? 0)) throw new Error('Session revoked');
    req.accountId = payload.sub;
    req.userId = await activeWorkspace(payload.sub, req.cookies?.[WORKSPACE_COOKIE]);
    next();
  } catch {
    res.clearCookie('session', { ...sessionCookieOptions, maxAge: undefined });
    return res.status(401).json({ error: 'Session expired' });
  }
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
    if (!key || (await activeWorkspace(key.createdById, key.userId)) !== key.userId) {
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
    next();
  } catch (error) {
    next(error);
  }
}

/** Signs a person out everywhere, for example after a password reset. */
export async function endSessions(userId: string): Promise<void> {
  await redis.set(keys.sessionFloor(userId), String(Date.now() / 1000), 'EX', SESSION_TTL_SECONDS);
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
