import { encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { GOOGLE_HOSTS, GOOGLE_SMTP_PORT, googleToken } from './googleMailbox.js';
import { MICROSOFT_HOSTS, microsoftToken } from './microsoft.js';

const IMAP: Record<OAuthMailbox, string> = {
  google: GOOGLE_HOSTS.imap,
  microsoft: MICROSOFT_HOSTS.imap,
};

/**
 * Stores a mailbox after a successful OAuth sign-in. Connecting a known
 * address again replaces its login, clears its connection error and its
 * failure count, but does not resume a mailbox that SupMail paused: the
 * person resumes it in the list, after reading why it was paused.
 */
export async function saveOAuthMailbox(
  userId: string,
  provider: OAuthMailbox,
  login: { email: string; name: string; refreshToken: string },
): Promise<{ id: string; quarantined: boolean }> {
  const connection = {
    oauthProvider: provider,
    oauthRefreshToken: encryptSecret(login.refreshToken),
    smtpHost: OAUTH_SMTP[provider].host,
    smtpPort: OAUTH_SMTP[provider].port,
    smtpUser: login.email,
    smtpPassword: null,
    imapHost: IMAP[provider],
    imapPort: 993,
    imapUser: login.email,
    imapPassword: null,
    imapError: null,
    failStreak: 0,
  };
  const row = await prisma.sender.upsert({
    where: { userId_email: { userId, email: login.email } },
    create: { userId, email: login.email, displayName: login.name || null, ...connection },
    update: connection,
    select: { id: true, quarantinedAt: true },
  });
  return { id: row.id, quarantined: Boolean(row.quarantinedAt) };
}

/** Providers whose mailboxes sign in with OAuth. */
export type OAuthMailbox = 'google' | 'microsoft';

/** SMTP server of each OAuth provider. */
export const OAUTH_SMTP: Record<OAuthMailbox, { host: string; port: number }> = {
  google: { host: GOOGLE_HOSTS.smtp, port: GOOGLE_SMTP_PORT },
  microsoft: { host: MICROSOFT_HOSTS.smtp, port: 587 },
};

/**
 * The access token of a mailbox that signed in with OAuth, or null for a
 * mailbox with a password. SMTP and IMAP both use it, so a token problem
 * shows the same message on sending and on reading replies.
 */
export async function oauthAccessToken(sender: {
  id: string;
  oauthProvider?: string | null;
}): Promise<string | null> {
  if (sender.oauthProvider === 'microsoft') return microsoftToken(sender.id);
  if (sender.oauthProvider === 'google') return googleToken(sender.id);
  return null;
}
