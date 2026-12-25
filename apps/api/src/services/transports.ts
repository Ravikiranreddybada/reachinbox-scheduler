import { createHash } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { systemMailRoute } from '../domain/systemMail.js';
import { decryptSecret } from '../lib/crypto.js';
import { resolvePublicHost } from '../lib/safeHttp.js';
import { OAUTH_SMTP, type OAuthMailbox, oauthAccessToken } from './mailboxAuth.js';

export interface SenderCredentials {
  id: string;
  smtpUser: string | null;
  smtpPassword: string | null;
  smtpHost?: string | null;
  smtpPort?: number | null;
  oauthProvider?: string | null;
}

/** A mail server chosen by the user. Without one, the default host is used. */
export interface SmtpServer {
  host: string;
  port: number;
}

const MAX_SENDER_TRANSPORTS = 50;

async function serverOptions(server?: SmtpServer) {
  if (!server || server.host === env.ETHEREAL_HOST) return {};
  return {
    // Connect to the checked address, but verify the certificate against the real name.
    host: await resolvePublicHost(server.host),
    port: server.port,
    secure: server.port === 465,
    tls: { servername: server.host },
  };
}

type SmtpAuth =
  { user: string; pass: string } | { type: 'OAuth2'; user: string; accessToken: string };

function smtpOptions(auth?: SmtpAuth, maxConnections = 10) {
  return {
    host: env.ETHEREAL_HOST,
    port: env.ETHEREAL_PORT,
    secure: env.ETHEREAL_PORT === 465,
    auth,
    pool: true,
    // The pool would send a message again by itself when a connection closes
    // mid-send, even if the server already has it. Retries are the worker's job.
    maxRequeues: 0,
    maxConnections: Math.min(maxConnections, 10),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  };
}

/** Shared account from the environment: used by senders that have no login of their own. */
const defaultTransport: Transporter =
  env.DELIVERY_TRANSPORT === 'stream'
    ? nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' })
    : nodemailer.createTransport(
        smtpOptions(
          env.ETHEREAL_USER && env.ETHEREAL_PASSWORD
            ? { user: env.ETHEREAL_USER, pass: env.ETHEREAL_PASSWORD }
            : undefined,
          env.WORKER_CONCURRENCY,
        ),
      );

/** Account mail with its own login, so it can be real while the shared server is a test one. */
const systemTransport: Transporter | null =
  env.DELIVERY_TRANSPORT !== 'stream' && systemMailRoute(env)?.own
    ? nodemailer.createTransport({
        ...smtpOptions({ user: env.SYSTEM_SMTP_USER!, pass: env.SYSTEM_SMTP_PASSWORD! }, 2),
        host: env.SYSTEM_SMTP_HOST,
        port: env.SYSTEM_SMTP_PORT,
        secure: env.SYSTEM_SMTP_PORT === 465,
      })
    : null;

export const accountMailTransport = () => systemTransport ?? defaultTransport;

/** Insertion-ordered, so the first key is the oldest entry. */
const senderTransports = new Map<string, Transporter>();

/**
 * Returns the SMTP transport for a sender. A sender with its own login sends
 * through its own authenticated connection pool; the rest share the default
 * account. Pools are cached by credentials, so a changed password is picked up
 * on the next send, and at most 50 pools stay open.
 */
export async function transportFor(sender: SenderCredentials): Promise<Transporter> {
  if (env.DELIVERY_TRANSPORT === 'stream' || !sender.smtpUser) return defaultTransport;
  const token = await oauthAccessToken(sender);
  if (!token && !sender.smtpPassword) return defaultTransport;
  const server = sender.smtpHost
    ? { host: sender.smtpHost, port: sender.smtpPort ?? 587 }
    : undefined;
  const cacheKey = `${sender.id}:${server?.host ?? ''}:${server?.port ?? ''}:${sender.smtpUser}:${createHash(
    'sha256',
  )
    .update(token ?? sender.smtpPassword!)
    .digest('hex')
    .slice(0, 16)}`;
  const cached = senderTransports.get(cacheKey);
  if (cached) return cached;
  const custom = await serverOptions(server);
  const raced = senderTransports.get(cacheKey);
  if (raced) return raced;
  const transport = nodemailer.createTransport({
    ...smtpOptions(
      token
        ? { type: 'OAuth2', user: sender.smtpUser, accessToken: token }
        : { user: sender.smtpUser, pass: decryptSecret(sender.smtpPassword!) },
      2,
    ),
    ...custom,
  });
  senderTransports.set(cacheKey, transport);
  if (senderTransports.size > MAX_SENDER_TRANSPORTS) {
    const oldest = senderTransports.keys().next().value;
    if (oldest) {
      senderTransports.get(oldest)?.close();
      senderTransports.delete(oldest);
    }
  }
  return transport;
}

export async function verifyDefaultTransport(): Promise<void> {
  if (env.DELIVERY_TRANSPORT === 'stream') return;
  if (!env.ETHEREAL_USER || !env.ETHEREAL_PASSWORD) {
    throw new Error(
      'Ethereal SMTP credentials are missing. Configure ETHEREAL_USER and ETHEREAL_PASSWORD.',
    );
  }
  await defaultTransport.verify();
}

/** Checks a login against the SMTP server without caching it. */
export const verifySmtpLogin = (user: string, pass: string, server?: SmtpServer): Promise<void> =>
  probeLogin({ user, pass }, server);

/** Checks a fresh OAuth sign-in against the provider's SMTP server. */
export const verifyOAuthSmtp = (
  provider: OAuthMailbox,
  user: string,
  accessToken: string,
): Promise<void> => probeLogin({ type: 'OAuth2', user, accessToken }, OAUTH_SMTP[provider]);

async function probeLogin(auth: SmtpAuth, server?: SmtpServer): Promise<void> {
  if (env.DELIVERY_TRANSPORT === 'stream') return;
  const probe = nodemailer.createTransport({
    ...smtpOptions(auth, 1),
    ...(await serverOptions(server)),
    pool: false,
  });
  try {
    await probe.verify();
  } finally {
    probe.close();
  }
}

export function closeTransports(): void {
  defaultTransport.close();
  systemTransport?.close();
  for (const transport of senderTransports.values()) transport.close();
  senderTransports.clear();
}
