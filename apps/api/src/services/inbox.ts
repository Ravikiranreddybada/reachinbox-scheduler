import { Prisma, type Sender } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { TZDate } from '@date-fns/tz';
import { env } from '../config/env.js';
import { readOptions, readSchedule } from '../domain/campaignConfig.js';
import { returnDate } from '../domain/outOfOffice.js';
import { leadSchedule, nextSendTime } from '../domain/sendWindow.js';
import { recordEmailEvent } from './emailEvents.js';
import {
  asksToStop,
  isAutomatic,
  isBounce,
  isComplaint,
  isOpportunityTag,
  newText,
  suggestTag,
} from '../domain/replyIntent.js';
import { HttpError } from '../http/errors.js';
import { htmlToText, sanitizeEmailHtml } from '../lib/html.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { enqueueDeliveries, enqueueSearchSync } from '../queues/emailQueue.js';
import { publishEvent } from '../events/publisher.js';
import { accountSettings } from './accountSettings.js';
import { aiEnabledFor, sortReply } from './ai.js';
import { storeReplyDraft } from './replyDraft.js';
import { emitWebhook, inBackground, notify } from './activity.js';
import { applyBounceProtection, cleanUpStopped, stopLeads, stopLeadsIn } from './sequence.js';
import { checkBounceSpike } from './mailboxHealth.js';
import { suppressRecipient } from './suppressions.js';
import { dealFromTag } from './deals.js';
import { hubspotFromTag } from './hubspot.js';
import { ownEmailIds } from '../lib/mailIdentity.js';

export interface ReceivedMessage {
  messageId: string;
  /** In-Reply-To and References, in any order. */
  references: string[];
  from: { address: string; name: string };
  to: string;
  subject: string;
  html: string;
  text: string;
  date: Date;
  /** From the delivery-status part: a final failure, not a delay notice. */
  hardBounce: boolean;
  headers: Map<string, string>;
}

const MAX_BODY = 200_000;
const OPT_OUT_NOTE = 'Asked in a reply to stop';

export type IngestResult = 'duplicate' | 'complaint' | 'bounce' | 'automatic' | 'reply' | 'other';

/**
 * A spam report names the email in its attached copy. The recipient is
 * suppressed, which stops the lead everywhere, and the report counts against
 * the mailbox's health score.
 */
async function recordComplaint(sender: Sender, message: ReceivedMessage): Promise<void> {
  const ids = ownEmailIds(`${message.references.join(' ')} ${message.text} ${message.html}`);
  const email = await prisma.email.findFirst({
    where: { id: { in: ids }, userId: sender.userId, status: 'SENT' },
  });
  if (!email) return;
  await suppressRecipient(sender.userId, email.recipient, 'COMPLAINT', 'Reported as spam');
  logger.warn({ event: 'email.complaint', emailId: email.id, senderId: email.senderId });
}

async function recordBounce(sender: Sender, message: ReceivedMessage): Promise<void> {
  const ids = ownEmailIds(`${message.references.join(' ')} ${message.text} ${message.html}`);
  const email = await prisma.email.findFirst({
    where: { id: { in: ids }, userId: sender.userId, bouncedAt: null },
  });
  if (!email || !message.hardBounce) return;
  if (email.campaignLeadId) {
    await stopLeads({ id: email.campaignLeadId }, 'BOUNCED', 'The address bounced.');
  }
  await suppressRecipient(sender.userId, email.recipient, 'BOUNCE', 'Bounce message received');
  // Last, because it marks the bounce as handled. A crash before it repeats safe steps only.
  await prisma.email.update({ where: { id: email.id }, data: { bouncedAt: new Date() } });
  await applyBounceProtection(email.campaignId);
  await checkBounceSpike(email.senderId);
  inBackground(
    emitWebhook(sender.userId, 'email.bounced', {
      emailId: email.id,
      campaignId: email.campaignId,
      recipient: email.recipient,
    }),
    'email.bounced_event',
  );
}

/** The email that this message answers: by thread headers, or by address as a fallback. */
async function findOriginal(sender: Sender, message: ReceivedMessage) {
  const include = { campaignLead: true, campaign: true } as const;
  const ids = ownEmailIds(message.references.join(' '));
  if (ids.length) {
    const match = await prisma.email.findFirst({
      where: { id: { in: ids }, userId: sender.userId },
      orderBy: { sentAt: 'desc' },
      include,
    });
    if (match) return match;
  }
  return prisma.email.findFirst({
    where: {
      userId: sender.userId,
      senderId: sender.id,
      recipient: message.from.address,
      status: 'SENT',
      // Mail from before the outreach is not a reply to it.
      sentAt: { lte: message.date },
      campaign: { kind: { notIn: ['PLACEMENT', 'TEST', 'INVITE'] } },
    },
    orderBy: { sentAt: 'desc' },
    include,
  });
}

/**
 * An out-of-office reply with a plain return date: the lead's next step waits
 * until that day. The gate checks `resumeAt` on every attempt, so a job that
 * fires early only waits again; moving `scheduledAt` keeps the screens right.
 * Only ever moves later, so a second auto reply cannot pull a step forward.
 */
async function holdUntilBack(
  campaignLeadId: string,
  schedule: Prisma.JsonValue,
  text: string,
  received: Date,
): Promise<void> {
  const back = returnDate(text, received, env.OUT_OF_OFFICE_MAX_DAYS);
  if (!back) return;
  const row = await prisma.campaignLead.findUnique({
    where: { id: campaignLeadId },
    select: { resumeAt: true, lead: { select: { custom: true, location: true } } },
  });
  if (!row) return;
  const hours = leadSchedule(readSchedule(schedule), row.lead);
  const resumeAt = new Date(
    new TZDate(back.year, back.month - 1, back.day, 0, 0, hours.timezone).getTime(),
  );
  if (resumeAt <= received || (row.resumeAt && row.resumeAt >= resumeAt)) return;
  await prisma.campaignLead.update({ where: { id: campaignLeadId }, data: { resumeAt } });
  const at = nextSendTime(hours, resumeAt) ?? resumeAt;
  const waiting = await prisma.email.findMany({
    where: { campaignLeadId, status: 'SCHEDULED', scheduledAt: { lt: at } },
    select: { id: true },
  });
  if (!waiting.length) return;
  await prisma.email.updateMany({
    where: { id: { in: waiting.map((email) => email.id) }, status: 'SCHEDULED' },
    data: { scheduledAt: at },
  });
  const day = resumeAt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: hours.timezone,
  });
  await Promise.all(
    waiting.map((email) =>
      recordEmailEvent(
        email.id,
        'waiting',
        `Moved: the lead's automatic reply says they are back on ${day}.`,
        {
          until: at.toISOString(),
        },
      ),
    ),
  );
}

/** Imports one received message. Safe to repeat: the Message-ID is unique per user. */
export async function ingestMessage(
  sender: Sender,
  message: ReceivedMessage,
): Promise<IngestResult> {
  const { userId } = sender;
  const known = await prisma.message.count({ where: { userId, messageId: message.messageId } });
  if (known) return 'duplicate';
  const signals = { ...message, from: message.from.address };
  // Before the bounce check: some feedback loops send from a mailer-daemon address.
  if (isComplaint(signals)) {
    await recordComplaint(sender, message);
    return 'complaint';
  }
  if (isBounce(signals)) {
    await recordBounce(sender, message);
    return 'bounce';
  }

  const automatic = isAutomatic(signals);
  const original = await findOriginal(sender, message);
  const contact = message.from.address.toLowerCase();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const settings = accountSettings.parse(user.settings);
  const text = message.text || htmlToText(message.html);
  // Judged on what they wrote, never on our own quoted footer.
  const optOut = Boolean(original) && !automatic && asksToStop(text);
  const optOutEmails =
    original && optOut ? [...new Set([contact, original.recipient.toLowerCase()])] : [];
  const sorted =
    original && !automatic && !optOut && settings.autoTag && settings.aiTag
      ? await sortReply(userId, newText(text))
      : undefined;
  const byRules = original && !automatic && !optOut && settings.autoTag ? suggestTag(text) : null;
  const guessed = sorted === undefined ? byRules : sorted;
  const tag = optOut && settings.autoTag ? 'Not Interested' : guessed;
  // The lead this conversation is about: from the campaign, else by the contact's address.
  const leadId =
    original?.campaignLead?.leadId ??
    (
      await prisma.lead.findUnique({
        where: { userId_email: { userId, email: contact } },
        select: { id: true },
      })
    )?.id ??
    null;
  const preview = text.replace(/\s+/g, ' ').trim().slice(0, 160);

  const stored = await prisma
    .$transaction(async (tx) => {
      // One lock per contact, so two messages imported together share one thread.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`thread|${userId}|${contact}`}, 0))`;
      const existing = await tx.thread.findFirst({
        where: original?.threadId
          ? { id: original.threadId }
          : {
              userId,
              contactEmail: contact,
              senderId: sender.id,
              ...(original?.campaignLeadId ? { campaignLeadId: original.campaignLeadId } : {}),
            },
        orderBy: { lastMessageAt: 'desc' },
      });
      const state = {
        preview,
        unread: true,
        done: false,
        archived: false,
        automatic,
        lastDirection: 'INBOUND' as const,
        lastMessageAt: message.date,
      };
      const row = existing
        ? await tx.thread.update({
            where: { id: existing.id },
            data: {
              ...state,
              tag: existing.tag ?? tag,
              automatic: automatic && existing.automatic,
              leadId: existing.leadId ?? leadId,
            },
          })
        : await tx.thread.create({
            data: {
              ...state,
              tag,
              userId,
              senderId: sender.id,
              campaignId: original?.campaignId,
              campaignLeadId: original?.campaignLeadId,
              leadId,
              contactEmail: contact,
              contactName: message.from.name.slice(0, 200),
              subject: message.subject.slice(0, 998),
              primary: Boolean(original),
            },
          });
      await tx.message.create({
        data: {
          threadId: row.id,
          userId,
          direction: 'INBOUND',
          messageId: message.messageId,
          fromEmail: contact,
          fromName: message.from.name.slice(0, 200),
          toEmail: message.to.slice(0, 500),
          subject: message.subject.slice(0, 998),
          html: sanitizeEmailHtml(message.html.slice(0, MAX_BODY)),
          text: text.slice(0, MAX_BODY),
          automatic,
          sentAt: message.date,
        },
      });
      if (!original || automatic) return { thread: row, stopped: null };
      // With the message: after a crash the message is a duplicate, so the block must be saved too.
      await tx.suppression.createMany({
        data: optOutEmails.map((email) => ({
          userId,
          email,
          reason: 'UNSUBSCRIBE' as const,
          note: OPT_OUT_NOTE,
        })),
        skipDuplicates: true,
      });
      // In the same transaction as the message: after a crash the message would count as a
      // duplicate, and the follow-up would still go out.
      await tx.email.updateMany({
        where: { id: original.id, repliedAt: null },
        data: { repliedAt: message.date },
      });
      if (!original.campaignLeadId) return { thread: row, stopped: null };
      await tx.campaignLead.updateMany({
        where: { id: original.campaignLeadId, repliedAt: null },
        data: { repliedAt: message.date },
      });
      if (isOpportunityTag(tag, settings.positiveTags)) {
        await tx.campaignLead.update({
          where: { id: original.campaignLeadId },
          data: { opportunity: true },
        });
      }
      const stopped = readOptions(original.campaign.options).stopOnReply
        ? await stopLeadsIn(tx, { id: original.campaignLeadId }, 'REPLIED', 'The lead replied.')
        : null;
      return { thread: row, stopped };
    })
    .catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    });
  if (!stored) return 'duplicate';
  const { thread, stopped } = stored;
  if (stopped) await cleanUpStopped(stopped);
  // Stops the person in every campaign and cancels what still waits.
  for (const email of optOutEmails) {
    await suppressRecipient(userId, email, 'UNSUBSCRIBE', OPT_OUT_NOTE);
  }

  publishEvent(userId, { type: 'thread.updated', threadId: thread.id });
  if (automatic) {
    if (original?.campaignLeadId && original.campaign.kind === 'SEQUENCE') {
      await holdUntilBack(
        original.campaignLeadId,
        original.campaign.schedule,
        text,
        message.date,
      ).catch((error) => logger.warn({ event: 'ooo.failed', err: error, emailId: original.id }));
    }
    return 'automatic';
  }
  if (!original) return 'other';

  const data = { threadId: thread.id, campaignId: original.campaignId, from: contact, tag };
  inBackground(
    Promise.all([
      emitWebhook(userId, 'reply.received', data),
      isOpportunityTag(tag, settings.positiveTags)
        ? emitWebhook(userId, 'lead.interested', data)
        : undefined,
      dealFromTag(userId, thread.id, thread.tag, settings),
      hubspotFromTag(userId, thread.id, thread.tag, settings),
      notify(userId, {
        type: 'reply.received',
        title: `${message.from.name || contact} replied`,
        body: preview,
        href: `/onebox?thread=${thread.id}`,
      }),
    ]),
    'reply.event',
  );
  const wantsDraft =
    original.campaign.kind === 'SEQUENCE' &&
    readOptions(original.campaign.options).aiReplyDrafts &&
    (await aiEnabledFor(userId));
  // Nobody needs a prepared answer for a clear "no".
  if (wantsDraft && !optOut && tag !== 'Not Interested') {
    inBackground(storeReplyDraft(userId, thread.id), 'ai.reply_draft');
  }
  logger.info({ event: 'reply.received', threadId: thread.id, tag });
  return 'reply';
}

/** One hidden campaign per user carries system mail through the normal delivery path. */
export async function systemCampaign(
  userId: string,
  kind: 'REPLY' | 'PLACEMENT' | 'TEST' | 'INVITE',
) {
  const idempotencyKey = `system:${kind.toLowerCase()}`;
  // createMany ignores a duplicate, but an upsert fails when two requests race.
  await prisma.campaign.createMany({
    data: [{ userId, idempotencyKey, payloadHash: 'system', kind, name: idempotencyKey }],
    skipDuplicates: true,
  });
  return prisma.campaign.findUniqueOrThrow({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
  });
}

export async function sendReply(
  userId: string,
  threadId: string,
  input: { body: string; sendAt?: string; idempotencyKey: string },
) {
  const thread = await prisma.thread.findFirst({
    where: { id: threadId, userId },
    include: { sender: true, messages: { orderBy: { sentAt: 'desc' }, take: 1 } },
  });
  if (!thread) throw new HttpError(404, 'Conversation not found');
  if (!thread.sender) throw new HttpError(409, 'The email account of this thread was removed.');
  const body = sanitizeEmailHtml(input.body);
  if (!htmlToText(body)) throw new HttpError(400, 'Write a message first.', 'EMPTY_BODY');
  const suppressed = await prisma.suppression.count({
    where: { userId, email: thread.contactEmail },
  });
  if (suppressed) {
    throw new HttpError(409, 'This person is on your blocklist. Remove them there first.');
  }
  const campaign = await systemCampaign(userId, 'REPLY');
  const key = createHash('sha256').update(`reply\0${threadId}\0${input.idempotencyKey}`);
  const idempotencyKey = key.digest('hex');
  await prisma.email.createMany({
    skipDuplicates: true,
    data: [
      {
        userId,
        senderId: thread.sender.id,
        campaignId: campaign.id,
        threadId,
        recipient: thread.contactEmail,
        subject: `Re: ${thread.subject.replace(/^(re:\s*)+/i, '')}`,
        body,
        inReplyTo: thread.messages[0]?.messageId,
        scheduledAt: input.sendAt ? new Date(input.sendAt) : new Date(),
        idempotencyKey,
      },
    ],
  });
  const email = await prisma.email.findUniqueOrThrow({
    where: { userId_idempotencyKey: { userId, idempotencyKey } },
  });
  await prisma.thread.update({
    where: { id: threadId },
    data: { draft: null, unread: false, remindAt: null },
  });
  // A person answered: AI answers still waiting for this conversation are out of date.
  await prisma.replyDraft.updateMany({
    where: { threadId, status: { in: ['PENDING', 'HANDOFF'] } },
    data: { status: 'SUPERSEDED', decidedAt: new Date() },
  });
  await enqueueDeliveries([email]);
  await enqueueSearchSync([email.id]);
  return { emailId: email.id, status: email.status, scheduledAt: email.scheduledAt };
}

/** Brings back conversations whose reminder time has come. */
export async function fireReminders(now = new Date()): Promise<number> {
  const due = await prisma.thread.findMany({ where: { remindAt: { lte: now } }, take: 200 });
  for (const thread of due) {
    const claimed = await prisma.thread.updateMany({
      where: { id: thread.id, remindAt: thread.remindAt },
      data: { remindAt: null, unread: true, done: false, archived: false },
    });
    if (!claimed.count) continue;
    await notify(thread.userId, {
      type: 'reminder',
      title: `Reminder: ${thread.contactName || thread.contactEmail}`,
      body: thread.subject,
      href: `/onebox?thread=${thread.id}`,
    });
    publishEvent(thread.userId, { type: 'thread.updated', threadId: thread.id });
  }
  return due.length;
}

export const newMessageId = () => `<${randomUUID()}@imported.local>`;
