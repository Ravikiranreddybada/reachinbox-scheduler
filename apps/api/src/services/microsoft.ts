import type { Sender } from '@prisma/client';
import { env } from '../config/env.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';

/** Sign-in for Outlook and Microsoft 365 mailboxes, which do not accept passwords any more. */
export const MICROSOFT_HOSTS = { smtp: 'smtp.office365.com', imap: 'outlook.office365.com' };
export const microsoftEnabled = Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET);

const AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const SCOPES = [
  'openid',
  'email',
  'profile',
  'offline_access',
  'https://outlook.office.com/SMTP.Send',
  'https://outlook.office.com/IMAP.AccessAsUser.All',
].join(' ');
const EARLY_MS = 5 * 60_000;

interface TokenAnswer {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  error?: string;
}

export function microsoftLoginUrl(state: string, challenge: string): string {
  const query = new URLSearchParams({
    client_id: env.MICROSOFT_CLIENT_ID!,
    response_type: 'code',
    redirect_uri: env.MICROSOFT_REDIRECT_URI,
    response_mode: 'query',
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `${AUTHORITY}/authorize?${query}`;
}

async function askToken(params: Record<string, string>): Promise<TokenAnswer> {
  const response = await fetch(`${AUTHORITY}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.MICROSOFT_CLIENT_ID!,
      client_secret: env.MICROSOFT_CLIENT_SECRET!,
      ...params,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  return (await response.json()) as TokenAnswer;
}

/** Exchanges the code and reads the mailbox address from the ID token. */
export async function finishMicrosoftLogin(code: string, verifier: string) {
  const answer = await askToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: env.MICROSOFT_REDIRECT_URI,
    code_verifier: verifier,
  });
  if (!answer.access_token || !answer.refresh_token || !answer.id_token) {
    throw new Error(`Microsoft gave no token: ${answer.error ?? 'unknown'}`);
  }
  // The token came straight from Microsoft over TLS. The address only names the
  // mailbox: Microsoft itself rejects a login to a mailbox of someone else.
  const claims = JSON.parse(
    Buffer.from(answer.id_token.split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as { email?: string; preferred_username?: string; name?: string };
  const email = (claims.preferred_username ?? claims.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Microsoft gave no mailbox address');
  return {
    email,
    name: claims.name ?? '',
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token,
  };
}

const cache = new Map<string, { token: string; source: string; expiresAt: number }>();
const running = new Map<string, Promise<string>>();

async function refresh(sender: Sender): Promise<string> {
  const source = sender.oauthRefreshToken!;
  const answer = await askToken({
    grant_type: 'refresh_token',
    refresh_token: decryptSecret(source),
    scope: SCOPES,
  });
  if (!answer.access_token) {
    throw new Error(
      answer.error === 'invalid_grant'
        ? 'The Microsoft sign-in expired. Connect this account again.'
        : `Microsoft sign-in failed: ${answer.error ?? 'unknown'}`,
    );
  }
  let stored = source;
  if (answer.refresh_token) {
    stored = encryptSecret(answer.refresh_token);
    // Only if nobody connected the account again in the meantime.
    const saved = await prisma.sender.updateMany({
      where: { id: sender.id, oauthRefreshToken: source },
      data: { oauthRefreshToken: stored },
    });
    if (!saved.count) stored = source;
  }
  cache.set(sender.id, {
    token: answer.access_token,
    source: stored,
    expiresAt: Date.now() + (answer.expires_in ?? 3600) * 1000,
  });
  return answer.access_token;
}

/** A valid access token. Parallel sends of one account share one refresh. */
export async function microsoftToken(senderId: string): Promise<string> {
  const sender = await prisma.sender.findUniqueOrThrow({ where: { id: senderId } });
  if (!microsoftEnabled || !sender.oauthRefreshToken) {
    throw new Error('Microsoft sign-in is not set up for this account.');
  }
  const known = cache.get(senderId);
  if (known?.source === sender.oauthRefreshToken && known.expiresAt - EARLY_MS > Date.now()) {
    return known.token;
  }
  const open = running.get(senderId);
  if (open) return open;
  const task = refresh(sender).finally(() => running.delete(senderId));
  running.set(senderId, task);
  return task;
}
