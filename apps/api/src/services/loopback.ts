import type { Request } from 'express';
import type { ApiCall } from '../domain/actions.js';

/**
 * Runs an API call against this same process, with the caller's own
 * credentials. Nothing is trusted more than the original request: roles, key
 * scopes, audit, rate limits and validation all run again.
 */
export async function callOwnApi(
  req: Request,
  call: ApiCall,
  credentials: { authorization?: string; cookie?: string },
): Promise<{ status: number; body: unknown }> {
  const port = req.socket.localPort;
  const response = await fetch(`http://127.0.0.1:${port}${call.path}`, {
    method: call.method,
    headers: {
      'content-type': 'application/json',
      ...(credentials.authorization ? { authorization: credentials.authorization } : {}),
      ...(credentials.cookie ? { cookie: credentials.cookie } : {}),
      ...(typeof req.id === 'string' ? { 'x-request-id': `${req.id}:call` } : {}),
    },
    ...(call.body ? { body: JSON.stringify(call.body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text.slice(0, 10_000);
  }
  return { status: response.status, body };
}
