import type { Sender } from '@prisma/client';
import { ImapFlow } from 'imapflow';
import { type AddressObject, simpleParser } from 'mailparser';
import { env } from '../config/env.js';
import { decryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { withLeaderLock } from '../lib/leaderLock.js';
import { logger } from '../lib/logger.js';
import { resolvePublicHost } from '../lib/safeHttp.js';
import { oauthAccessToken } from './mailboxAuth.js';
import { recordIncident } from './mailboxHealth.js';
import { EMAIL_ID_HEADERS } from '../lib/mailIdentity.js';
import { fireReminders, ingestMessage, newMessageId, type ReceivedMessage } from './inbox.js';

const FIRST_SYNC_DAYS = 7;
const MAX_PER_PASS = 200;
const PARALLEL_ACCOUNTS = 4;
const PLACEMENT_TIMEOUT_MS = 15 * 60_000;

export interface ImapLogin {
  host: string;
  port: number;
  user: string;
  pass?: string;
  accessToken?: string;
}

async function openClient({ host, port, user, pass, accessToken }: ImapLogin): Promise<ImapFlow> {
  const client = new ImapFlow({
    host: await resolvePublicHost(host),
    servername: host,
    port,
    secure: port === 993,
    // Without implicit TLS the server must offer STARTTLS: never send a password in clear text.
    ...(port === 993 ? {} : { doSTARTTLS: true }),
    auth: accessToken ? { user, accessToken } : { user, pass },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
  // Without a listener a dropped socket would crash the process.
  client.on('error', (error: Error) => logger.warn({ event: 'imap.socket_error', err: error }));
  await client.connect();
  return client;
}

export async function verifyImapLogin(login: ImapLogin): Promise<void> {
  const client = await openClient(login);
  await client.logout();
}

const loginOf = async (sender: Sender): Promise<ImapLogin> => ({
  host: sender.imapHost!,
  port: sender.imapPort ?? 993,
  user: sender.imapUser ?? sender.email,
  ...(sender.oauthProvider
    ? { accessToken: (await oauthAccessToken(sender))! }
    : { pass: decryptSecret(sender.imapPassword!) }),
});

const addressText = (value?: AddressObject | AddressObject[]) =>
  [value ?? []]
    .flat()
    .map((item) => item.text)
    .join(', ');

/** PostgreSQL text cannot hold a NUL character. */
const clean = (value: string) => value.replaceAll('\0', '');

export async function parseMessage(source: Buffer): Promise<ReceivedMessage> {
  const mail = await simpleParser(source);
  const from = mail.from?.value[0];
  const headers = new Map(
    mail.headerLines.map(({ key, line }) => [key, line.slice(line.indexOf(':') + 1).trim()]),
  );
  // A bounce keeps the original message in an attachment, and its ID is needed for the match.
  const attached = mail.attachments
    .filter((item) => /^(message|text)\//.test(item.contentType))
    .map((item) => item.content.toString('utf8').slice(0, 20_000))
    .join('\n');
  const text = `${mail.text ?? ''}${attached ? `\n${attached}` : ''}`;
  return {
    messageId: mail.messageId ?? newMessageId(),
    references: [mail.inReplyTo ?? [], mail.references ?? []].flat(),
    from: { address: (from?.address ?? '').toLowerCase(), name: clean(from?.name ?? '') },
    to: addressText(mail.to),
    subject: clean(mail.subject ?? ''),
    html: clean(mail.html || ''),
    text: clean(text),
    hardBounce: /^Action:\s*failed/im.test(text) && /^Status:\s*5\./im.test(text),
    date: mail.date ?? new Date(),
    headers,
  };
}

const MAX_MESSAGE_FAILURES = 3;
const failures = new Map<string, number>();

/**
 * Imports one message. A failure stops this pass, because the database can be
 * down. After three failures the message itself is bad, so it is skipped.
 */
async function importOne(sender: Sender, uid: number, source: Buffer): Promise<boolean> {
  const key = `${sender.id}:${uid}`;
  try {
    const message = await parseMessage(source);
    const own = message.from.address === sender.email.toLowerCase();
    if (
      !message.from.address ||
      own ||
      EMAIL_ID_HEADERS.some((name) => message.headers.has(name.toLowerCase()))
    )
      return false;
    await ingestMessage(sender, message);
    failures.delete(key);
    return true;
  } catch (error) {
    const count = (failures.get(key) ?? 0) + 1;
    if (count < MAX_MESSAGE_FAILURES) {
      failures.set(key, count);
      throw error;
    }
    failures.delete(key);
    logger.error({ event: 'imap.message_skipped', senderId: sender.id, uid, err: error });
    return false;
  }
}

/** Imports new INBOX messages of one account. The UID cursor makes a restart continue. */
export async function syncAccount(sender: Sender): Promise<number> {
  const client = await openClient(await loginOf(sender));
  let imported = 0;
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const mailbox = client.mailbox;
      if (!mailbox) return 0;
      const uidValidity = String(mailbox.uidValidity);
      const known = sender.imapUidValidity === uidValidity;
      const since = new Date(Date.now() - FIRST_SYNC_DAYS * 86_400_000);
      const found = await client.search(
        known ? { uid: `${sender.imapLastUid + 1}:*` } : { since },
        { uid: true },
      );
      // "n:*" always returns the last message, also when it is older than n.
      const uids = (found || [])
        .filter((uid) => !known || uid > sender.imapLastUid)
        .sort((a, b) => a - b)
        .slice(0, MAX_PER_PASS);
      const saveCursor = (uid: number) =>
        prisma.sender.update({
          where: { id: sender.id },
          data: {
            imapLastUid: uid,
            imapUidValidity: uidValidity,
            imapSyncedAt: new Date(),
            imapError: null,
          },
        });
      if (!uids.length) {
        await saveCursor(known ? sender.imapLastUid : Math.max(0, mailbox.uidNext - 1));
      }
      for (const uid of uids) {
        const item = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (item && item.source && (await importOne(sender, uid, item.source))) imported += 1;
        // Saved after each message, so a restart continues here.
        await saveCursor(uid);
      }
    } finally {
      lock.release();
    }
    await checkPlacements(sender, client);
  } finally {
    await client.logout().catch(() => client.close());
  }
  return imported;
}

/** Looks for open placement tests in the inbox and the junk folder of this account. */
async function checkPlacements(seed: Sender, client: ImapFlow): Promise<void> {
  const open = await prisma.placementResult.findMany({
    where: { seedId: seed.id, folder: 'PENDING', email: { status: 'SENT' } },
    include: { email: { select: { sentAt: true } } },
  });
  if (!open.length) return;
  const junk = (await client.list()).find((box) => box.specialUse === '\\Junk')?.path;
  const located = new Map<string, 'INBOX' | 'SPAM'>();
  for (const [path, folder] of [
    ['INBOX', 'INBOX'],
    [junk, 'SPAM'],
  ] as const) {
    if (!path) continue;
    const lock = await client.getMailboxLock(path, { readOnly: true });
    try {
      for (const row of open) {
        const hit = await client.search(
          { or: EMAIL_ID_HEADERS.map((name) => ({ header: { [name]: row.emailId } })) },
          { uid: true },
        );
        if (hit && hit.length) located.set(row.id, folder);
      }
    } finally {
      lock.release();
    }
  }
  for (const row of open) {
    const age = Date.now() - (row.email.sentAt?.getTime() ?? Date.now());
    const folder = located.get(row.id) ?? (age > PLACEMENT_TIMEOUT_MS ? 'MISSING' : null);
    if (!folder) continue;
    await prisma.placementResult.update({
      where: { id: row.id },
      data: { folder, checkedAt: new Date() },
    });
  }
}

export async function syncOne(sender: Sender): Promise<number> {
  try {
    const imported = await syncAccount(sender);
    if (sender.imapError) {
      await recordIncident(
        sender.id,
        sender.userId,
        'connection_ok',
        'Reading replies works again.',
      ).catch(() => undefined);
    }
    return imported;
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : 'Sync failed';
    await prisma.sender.update({ where: { id: sender.id }, data: { imapError: message } });
    // Only the change is an incident; the same error on every pass is not news.
    if (sender.imapError !== message) {
      await recordIncident(
        sender.id,
        sender.userId,
        'connection_error',
        `Reading replies failed: ${message}`,
      ).catch(() => undefined);
    }
    logger.warn({ event: 'imap.sync_failed', senderId: sender.id, err: error });
    return 0;
  }
}

async function syncAll(): Promise<void> {
  const accounts = await prisma.sender.findMany({
    // Paused mailboxes are read too: a reply must still stop the lead's follow-ups.
    where: {
      imapHost: { not: null },
      OR: [{ imapPassword: { not: null } }, { oauthRefreshToken: { not: null } }],
    },
    orderBy: { imapSyncedAt: { sort: 'asc', nulls: 'first' } },
  });
  const queue = [...accounts];
  await Promise.all(
    Array.from({ length: PARALLEL_ACCOUNTS }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await syncOne(next);
    }),
  );
}

/** A plain timer with a leader lock, not a cron job. The next run starts after the last ends. */
export function startInboxLoop(): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout;
  const run = async () => {
    await withLeaderLock('inbox', 10 * 60_000, async () => {
      await fireReminders();
      await syncAll();
    }).catch((error) => logger.error({ event: 'inbox.loop_failed', err: error }));
    if (!stopped) timer = setTimeout(run, env.IMAP_POLL_INTERVAL_MS).unref();
  };
  timer = setTimeout(run, 5_000).unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
