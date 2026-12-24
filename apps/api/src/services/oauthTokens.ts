import type { Sender } from '@prisma/client';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';

/** The answer of an OAuth token endpoint. */
export interface TokenAnswer {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  error?: string;
}

/** One mail provider that signs in with OAuth instead of a password. */
export interface OAuthProvider {
  name: string;
  enabled: boolean;
  /** Asks the provider for a new access token. */
  refresh: (refreshToken: string) => Promise<TokenAnswer>;
  /** Shown on the mailbox when the provider no longer accepts the stored sign-in. */
  expired: string;
}

const EARLY_MS = 5 * 60_000;
const cache = new Map<string, { token: string; source: string; expiresAt: number }>();
const running = new Map<string, Promise<string>>();

async function refresh(provider: OAuthProvider, sender: Sender): Promise<string> {
  const source = sender.oauthRefreshToken!;
  const answer = await provider.refresh(decryptSecret(source));
  if (!answer.access_token) {
    throw new Error(
      answer.error === 'invalid_grant'
        ? provider.expired
        : `${provider.name} sign-in failed: ${answer.error ?? 'unknown'}`,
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

/**
 * A valid access token for a mailbox of this provider. Tokens are kept until
 * five minutes before they expire, and parallel sends of one account share one
 * refresh. A new sign-in changes the stored refresh token, which drops the old one.
 */
export async function cachedAccessToken(provider: OAuthProvider, senderId: string) {
  const sender = await prisma.sender.findUniqueOrThrow({ where: { id: senderId } });
  if (!provider.enabled || !sender.oauthRefreshToken) {
    throw new Error(`${provider.name} sign-in is not set up for this account.`);
  }
  const known = cache.get(senderId);
  if (known?.source === sender.oauthRefreshToken && known.expiresAt - EARLY_MS > Date.now()) {
    return known.token;
  }
  const open = running.get(senderId);
  if (open) return open;
  const task = refresh(provider, sender).finally(() => running.delete(senderId));
  running.set(senderId, task);
  return task;
}

/** Reads the claims of an ID token that came straight from the provider over TLS. */
export function idTokenClaims(idToken: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'),
  ) as Record<string, unknown>;
}
