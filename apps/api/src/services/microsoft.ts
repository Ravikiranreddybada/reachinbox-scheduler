import { env } from '../config/env.js';
import {
  cachedAccessToken,
  idTokenClaims,
  type OAuthProvider,
  type TokenAnswer,
} from './oauthTokens.js';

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
  const claims = idTokenClaims(answer.id_token) as {
    email?: string;
    preferred_username?: string;
    name?: string;
  };
  const email = (claims.preferred_username ?? claims.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error('Microsoft gave no mailbox address');
  return {
    email,
    name: claims.name ?? '',
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token,
  };
}

const provider: OAuthProvider = {
  name: 'Microsoft',
  enabled: microsoftEnabled,
  refresh: (refreshToken) =>
    askToken({ grant_type: 'refresh_token', refresh_token: refreshToken, scope: SCOPES }),
  expired: 'The Microsoft sign-in expired. Connect this account again.',
};

/** A valid access token. Parallel sends of one account share one refresh. */
export const microsoftToken = (senderId: string): Promise<string> =>
  cachedAccessToken(provider, senderId);
