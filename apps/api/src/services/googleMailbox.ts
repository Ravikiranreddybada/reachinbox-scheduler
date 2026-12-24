import { env } from '../config/env.js';
import {
  cachedAccessToken,
  idTokenClaims,
  type OAuthProvider,
  type TokenAnswer,
} from './oauthTokens.js';

/**
 * Gmail and Google Workspace mailboxes by Google sign-in. It uses the OAuth
 * client of "Log In with Google". For a personal app the client can stay in
 * Google's testing mode: add yourself as a test user. Google then ends the
 * sign-in after 7 days, and the mailbox asks to be connected again.
 */
export const GOOGLE_HOSTS = { smtp: 'smtp.gmail.com', imap: 'imap.gmail.com' };
/** Port 465 is SMTP over TLS from the first byte. */
export const GOOGLE_SMTP_PORT = 465;
export const googleMailboxEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

/** Gmail's SMTP and IMAP accept OAuth only with the full mail scope. */
const SCOPES = ['openid', 'email', 'profile', 'https://mail.google.com/'].join(' ');

export function googleMailboxLoginUrl(state: string, challenge: string): string {
  const query = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    response_type: 'code',
    redirect_uri: env.GOOGLE_MAILBOX_REDIRECT_URI,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    // A refresh token is given only with offline access, and again only after consent.
    access_type: 'offline',
    prompt: 'consent select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
}

async function askToken(params: Record<string, string>): Promise<TokenAnswer> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      ...params,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  return (await response.json()) as TokenAnswer;
}

/** Exchanges the code. The address comes from the ID token and must be verified by Google. */
export async function finishGoogleMailboxLogin(code: string, verifier: string) {
  const answer = await askToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: env.GOOGLE_MAILBOX_REDIRECT_URI,
    code_verifier: verifier,
  });
  if (!answer.access_token || !answer.id_token) {
    throw new Error(`Google gave no token: ${answer.error ?? 'unknown'}`);
  }
  if (!answer.refresh_token) {
    // Without it the mailbox would stop after one hour.
    throw new Error('Google gave no refresh token');
  }
  const claims = idTokenClaims(answer.id_token) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  const email = (claims.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || claims.email_verified !== true) {
    throw new Error('Google gave no verified mailbox address');
  }
  return {
    email,
    name: claims.name ?? '',
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token,
  };
}

const provider: OAuthProvider = {
  name: 'Google',
  enabled: googleMailboxEnabled,
  refresh: (refreshToken) => askToken({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  expired:
    'The Google sign-in expired or was removed. Connect this account again. In testing mode Google ends it after 7 days.',
};

export const googleToken = (senderId: string): Promise<string> =>
  cachedAccessToken(provider, senderId);
