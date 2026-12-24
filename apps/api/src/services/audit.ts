import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';

/** Only small, non-secret facts belong in details: ids, names, roles, keys of settings. */
type Details = Record<string, string | number | boolean | string[] | null>;

/** Writes one audit row. A failure is logged and never fails the change itself. */
export async function recordAudit(
  req: Request,
  action: string,
  details: Details = {},
  workspaceId = req.userId!,
  targetId?: string,
): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        workspaceId,
        actorId: req.accountId ?? null,
        viaApiKey: Boolean(req.viaApiKey),
        action,
        targetId: targetId ?? (typeof details.memberId === 'string' ? details.memberId : null),
        details,
      },
    });
  } catch (error) {
    logger.warn({ event: 'audit.write_failed', action, err: error });
  }
}

const VERBS: Record<string, string> = { POST: 'created', PATCH: 'updated', PUT: 'updated' };
/** POST actions that only read, such as a preflight check. They are not changes. */
const READ_ONLY = new Set(['preflight']);
const isId = (part?: string) => Boolean(part && /^c[a-z0-9]{20,}$/.test(part));

/**
 * Names a write from its method and path below the mount point, for example
 * POST /:id/launch -> "campaign.launch" and DELETE /:id -> "campaign.deleted".
 * Returns the id in the path as the target.
 */
export function auditAction(
  resource: string,
  method: string,
  subPath: string,
): { action: string; targetId: string | null } | null {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return null;
  const parts = subPath.split('?')[0]!.split('/').filter(Boolean);
  const targetId = isId(parts[0]) ? parts[0]! : null;
  // Without an id, the first part is a collection action, like POST /import.
  const tail = (targetId ? parts.slice(1) : parts).filter((part) => !isId(part));
  if (tail.length && READ_ONLY.has(tail[tail.length - 1]!)) return null;
  if (tail.length) return { action: `${resource}.${tail.join('.')}`, targetId };
  if (verb === 'DELETE') return { action: `${resource}.deleted`, targetId };
  return { action: `${resource}.${VERBS[verb] ?? verb.toLowerCase()}`, targetId };
}

/** Records every successful write below this router, after the response is sent. */
export function auditWrites(resource: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const named = auditAction(resource, req.method, req.path);
    if (named) {
      res.on('finish', () => {
        if (res.statusCode >= 400) return;
        void recordAudit(req, named.action, {}, req.userId!, named.targetId ?? undefined);
      });
    }
    next();
  };
}
