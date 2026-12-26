import { DelayedError, type Job, UnrecoverableError, Worker } from 'bullmq';
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import {
  ABANDONED_MESSAGE,
  claimEmail,
  isTerminal,
  UNCONFIRMED_MESSAGE,
} from '../domain/delivery.js';
import { classifySendFailure } from '../domain/sendFailure.js';
import { publishEvent } from '../events/publisher.js';
import { prisma, redis } from '../lib/infra.js';
import { keys } from '../lib/keys.js';
import { logger } from '../lib/logger.js';
import { increment } from '../observability/metrics.js';
import {
  type DeliveryJobData,
  EMAIL_QUEUE,
  enqueueSearchSync,
  SEARCH_SYNC_QUEUE,
} from '../queues/emailQueue.js';
import {
  acquireSendStart,
  releaseQuota,
  reserveSendSlot,
  withJitter,
} from '../services/deliveryGate.js';
import { attachmentsForEmail } from '../services/attachmentCache.js';
import { recordEmailEvent } from '../services/emailEvents.js';
import { notifyQuotaReached } from '../services/notifications.js';
import { syncEmailsById } from '../services/search.js';
import { mayDeliverFrom, NOT_CONNECTED_MESSAGE, reachesNobody } from '../services/senderRule.js';
import { LEAD_STATUS, suppressionMessage, suppressRecipient } from '../services/suppressions.js';
import { emitWebhook, inBackground } from '../services/activity.js';
import {
  checkCampaignPolicy,
  type DeliveryEmail,
  deliveryInclude,
} from '../services/campaignGate.js';
import { releaseDaily } from '../services/dailyQuota.js';
import { buildContent, stepCopies } from '../services/emailContent.js';
import { checkBounceSpike, noteSendFailure, noteSendSuccess } from '../services/mailboxHealth.js';
import { fillSystemBody } from '../services/passwordReset.js';
import { fillInviteBody, isInviteMail } from '../services/workspaceInvites.js';
import {
  advanceSequence,
  applyBounceProtection,
  completeIfDone,
  publishNextStep,
  skipStep,
  switchBranch,
  stopLeads,
} from '../services/sequence.js';
import {
  accountMailTransport,
  transportFor,
  verifyDefaultTransport,
} from '../services/transports.js';
import { CAMPAIGN_ID_HEADER, EMAIL_ID_HEADER, messageIdFor } from '../lib/mailIdentity.js';

/**
 * A reserved slot may start this early to absorb timer jitter. It stays well
 * below the pacing interval, so it can never collapse two slots into one.
 */
const SLOT_TOLERANCE_MS = Math.min(20, Math.floor(env.MIN_SEND_INTERVAL_MS / 4));
const RECEIPT_TTL_SECONDS = 7 * 24 * 3600;

export const verifyDeliveryTransport = verifyDefaultTransport;

/** A permanent SMTP failure (5xx) will never succeed on retry. */
function smtpResponseCode(error: unknown): number {
  const code = (error as { responseCode?: unknown } | null)?.responseCode;
  return typeof code === 'number' ? code : 0;
}
/** Codes that mean "this recipient address is bad": the address is suppressed (a hard bounce). */
const BOUNCE_CODES = new Set([550, 551, 553, 554]);

const SCOPE_TEXT = {
  sender: "the mailbox's hourly limit",
  campaign: "the campaign's hourly limit",
  tenant: "the workspace's hourly limit",
  global: "SupMail's hourly limit for all workspaces",
} as const;

/** The SMTP server's own reply line, when the transport gives one. */
function serverReply(source: unknown): string {
  const response = (source as { response?: unknown } | null)?.response;
  return typeof response === 'string' ? response.slice(0, 500) : '';
}

function syncSearch(emailId: string): void {
  enqueueSearchSync([emailId]).catch((error) =>
    logger.warn({ event: 'search.enqueue_failed', emailId, err: error }),
  );
}

async function delayUntil(
  job: Job<DeliveryJobData>,
  token: string | undefined,
  at: number,
): Promise<never> {
  await job.moveToDelayed(at, token);
  throw new DelayedError();
}

/**
 * Records SENT. The Redis receipt is written first, straight after SMTP
 * accepts the message: if PostgreSQL is briefly unavailable, the BullMQ retry
 * finds the receipt and finalises the row without sending a second email.
 */
async function finalizeSent(
  email: DeliveryEmail,
  messageId: string,
  previewUrl: string | false,
  duplicatePrevented = false,
): Promise<void> {
  const sentAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.email.update({
      where: { id: email.id },
      data: {
        status: 'SENT',
        sentAt,
        // processingStartedAt is kept as the attempt start time for audits; the
        // lease logic only looks at PROCESSING rows.
        providerMessageId: messageId,
        errorMessage: null,
        testDelivery: reachesNobody(email.sender),
        previewUrl: reachesNobody(email.sender) ? previewUrl || null : null,
      },
    });
    await advanceSequence(tx, email, messageId, sentAt);
    if (email.threadId) {
      await tx.thread.update({
        where: { id: email.threadId },
        data: { lastDirection: 'OUTBOUND', lastMessageAt: sentAt },
      });
    }
  });
  // If this fails, the reconciler queues the follow-up from PostgreSQL.
  await publishNextStep(email).catch((error) =>
    logger.warn({ event: 'sequence.publish_failed', emailId: email.id, err: error }),
  );
  await completeIfDone(email.campaignId);
  if (!duplicatePrevented) {
    inBackground(
      emitWebhook(email.userId, 'email.sent', {
        emailId: email.id,
        campaignId: email.campaignId,
        recipient: email.recipient,
      }),
      'email.sent_event',
    );
  }
  increment('emails_sent_total');
  increment('send_lag_ms_sum', Math.max(0, sentAt.getTime() - email.scheduledAt.getTime()));
  increment('send_lag_ms_count');
  publishEvent(email.userId, {
    type: 'email.status',
    emailId: email.id,
    campaignId: email.campaignId,
    status: 'SENT',
    at: sentAt.toISOString(),
  });
  syncSearch(email.id);
  logger.info({
    event: 'email.sent',
    emailId: email.id,
    messageId,
    previewUrl,
    duplicatePrevented,
  });
}

/** Puts the links into mail that SupMail writes itself. Mail of a customer never changes here. */
async function fillLinks(email: DeliveryEmail, body: string): Promise<string> {
  const { kind } = email.campaign;
  if (kind !== 'SYSTEM' && kind !== 'INVITE') return body;
  // Never both: an invite holds names that people typed, and a name could copy another placeholder.
  return isInviteMail(email) ? fillInviteBody(email, body) : fillSystemBody(email, body);
}

export async function processDelivery(
  job: Job<DeliveryJobData, void, 'deliver'>,
  token?: string,
): Promise<void> {
  const email = await prisma.email.findUnique({
    where: { id: job.data.emailId },
    include: deliveryInclude,
  });
  if (!email || isTerminal(email.status)) return;
  const body = email.body ?? email.campaign.body ?? '';

  // 1. A receipt means SMTP already accepted this email: finish bookkeeping only.
  const receipt = await redis.get(keys.deliveryReceipt(email.id));
  if (receipt) {
    increment('duplicate_sends_prevented_total');
    return finalizeSent(email, receipt, false, true);
  }

  // 1b. Suppressed recipients (unsubscribed, bounced, complained) are never emailed.
  const suppressed = await prisma.suppression.findUnique({
    where: { userId_email: { userId: email.userId, email: email.recipient } },
    select: { reason: true },
  });
  if (suppressed) {
    const skipped = await prisma.email.updateMany({
      where: { id: email.id, status: 'SCHEDULED' },
      data: { status: 'CANCELLED', errorMessage: suppressionMessage(suppressed.reason) },
    });
    if (email.campaignLeadId) {
      const status = LEAD_STATUS[suppressed.reason];
      await stopLeads({ id: email.campaignLeadId }, status, suppressionMessage(suppressed.reason));
    }
    await completeIfDone(email.campaignId);
    if (skipped.count) {
      increment('emails_suppressed_total');
      publishEvent(email.userId, {
        type: 'email.status',
        emailId: email.id,
        campaignId: email.campaignId,
        status: 'CANCELLED',
        at: new Date().toISOString(),
      });
      syncSearch(email.id);
      logger.info({ event: 'email.suppressed', emailId: email.id, reason: suppressed.reason });
    }
    return;
  }

  // 1c. Campaign rules: pause, stop on reply, send window, daily limits. Checked on
  // every attempt and before the hourly quota, so a held email never uses quota.
  let slotAt = job.data.slotAt;
  const policy = await checkCampaignPolicy(email);
  if (policy.kind !== 'send') {
    if (slotAt !== undefined) {
      await releaseQuota([{ ...email, emailId: email.id }]).catch(() => undefined);
      await job.updateData({ emailId: email.id });
    }
    if (policy.kind === 'hold') {
      await recordEmailEvent(email.id, 'held', policy.reason);
      return;
    }
    if (policy.kind === 'defer') {
      await recordEmailEvent(email.id, 'waiting', policy.reason, {
        until: policy.at.toISOString(),
      });
      await prisma.email.updateMany({
        where: { id: email.id, status: 'SCHEDULED' },
        data: { scheduledAt: policy.at },
      });
      return delayUntil(job, token, withJitter(policy.at.getTime(), 30_000));
    }
    if (policy.kind === 'advance') {
      await skipStep(email, policy.reason);
      await publishNextStep(email);
    } else if (policy.kind === 'branch') {
      await switchBranch(email, policy.reason);
      await publishNextStep(email);
    } else {
      await prisma.email.updateMany({
        where: { id: email.id, status: 'SCHEDULED' },
        data: { status: 'CANCELLED', errorMessage: policy.reason },
      });
    }
    await releaseDaily([email.id]);
    if (policy.kind === 'skip' && policy.leadStatus && email.campaignLeadId) {
      await stopLeads({ id: email.campaignLeadId }, policy.leadStatus, policy.reason);
    }
    await completeIfDone(email.campaignId);
    publishEvent(email.userId, {
      type: 'email.status',
      emailId: email.id,
      campaignId: email.campaignId,
      status: 'CANCELLED',
      at: new Date().toISOString(),
    });
    syncSearch(email.id);
    return;
  }

  // 1d. The From address. SupMail's own account mail uses the server's address.
  if (email.campaign.kind !== 'SYSTEM' && !(await mayDeliverFrom(email.userId, email.sender))) {
    const refused = await prisma.email.updateMany({
      where: { id: email.id, status: 'SCHEDULED' },
      data: { status: 'FAILED', errorMessage: NOT_CONNECTED_MESSAGE },
    });
    if (!refused.count) return;
    await releaseDaily([email.id]).catch(() => undefined);
    if (email.campaignLeadId) {
      await stopLeads({ id: email.campaignLeadId }, 'STOPPED', NOT_CONNECTED_MESSAGE);
    }
    await completeIfDone(email.campaignId);
    increment('emails_failed_total');
    publishEvent(email.userId, {
      type: 'email.status',
      emailId: email.id,
      campaignId: email.campaignId,
      status: 'FAILED',
      at: new Date().toISOString(),
    });
    syncSearch(email.id);
    logger.warn({ event: 'email.sender_not_connected', emailId: email.id });
    return;
  }

  // 2. Admission: pacing and hourly quotas, reserved once per send.
  const now = Date.now();
  if (slotAt === undefined) {
    const decision = await reserveSendSlot({
      userId: email.userId,
      senderId: email.senderId,
      campaignId: email.campaignId,
      emailId: email.id,
      campaignHourlyLimit: email.campaign.hourlyLimit,
      now,
    });
    if (decision.kind === 'quota') {
      increment('quota_deferrals_total', 1, decision.scope);
      void notifyQuotaReached({
        userId: email.userId,
        senderEmail: email.sender.email,
        campaignId: email.campaignId,
        scope: decision.scope,
        limit: decision.limit,
        window: decision.window,
        resumesAt: decision.retryAt,
      }).catch((error) => logger.warn({ event: 'slack.quota_alert_failed', err: error }));
      await recordEmailEvent(
        email.id,
        'quota',
        `Waiting: ${SCOPE_TEXT[decision.scope]} of ${decision.limit} emails is used up.`,
        {
          scope: decision.scope,
          limit: decision.limit,
          until: new Date(decision.retryAt).toISOString(),
        },
      );
      logger.info({
        event: 'quota.exhausted',
        emailId: email.id,
        scope: decision.scope,
        resumesAt: new Date(decision.retryAt).toISOString(),
      });
      return delayUntil(job, token, withJitter(decision.retryAt));
    }
    if (decision.kind === 'defer') {
      increment('pace_deferrals_total');
      await recordEmailEvent(
        email.id,
        'pacing',
        'Waiting in line behind earlier emails from this mailbox.',
        {
          until: new Date(decision.retryAt).toISOString(),
        },
      );
      return delayUntil(job, token, withJitter(decision.retryAt, 5_000));
    }
    slotAt = decision.slotAt;
    await job.updateData({ ...job.data, slotAt });
    if (slotAt - now > 1_000) {
      await recordEmailEvent(
        email.id,
        'pacing',
        `Waiting its turn: the mailbox sends one email every ${Math.round(env.MIN_SEND_INTERVAL_MS / 1000)} seconds.`,
        { until: new Date(slotAt).toISOString() },
      );
    }
  }
  if (slotAt - Date.now() > SLOT_TOLERANCE_MS) return delayUntil(job, token, slotAt);
  const wait = await acquireSendStart(email.userId, email.senderId);
  if (wait > 0) return delayUntil(job, token, Date.now() + wait);

  // 3. Claim the row with compare-and-set; only one worker can win it.
  const claim = await claimEmail(email.id, new Date(), env.PROCESSING_LEASE_MS);
  if (claim.kind === 'terminal') return;
  if (claim.kind === 'abandoned') {
    // Quota stays charged: the message may really have been sent.
    increment('emails_abandoned_total');
    publishEvent(email.userId, {
      type: 'email.status',
      emailId: email.id,
      campaignId: email.campaignId,
      status: 'FAILED',
      at: new Date().toISOString(),
    });
    if (email.campaignLeadId) {
      await stopLeads({ id: email.campaignLeadId }, 'STOPPED', ABANDONED_MESSAGE);
    }
    await completeIfDone(email.campaignId);
    syncSearch(email.id);
    logger.error({ event: 'email.abandoned', emailId: email.id, reason: ABANDONED_MESSAGE });
    return;
  }
  if (claim.kind === 'held') {
    // Another worker holds a live lease; wait for it to finish or expire.
    return delayUntil(job, token, claim.leaseExpiresAt + 1_000);
  }

  // 4. Side effect.
  let info: { messageId: string };
  // Until the transport has the message, a failure cannot have sent anything.
  let handedOver = false;
  try {
    const attachments = await attachmentsForEmail(email);
    const content = buildContent(email, await fillLinks(email, body), await stepCopies(email));
    const transport =
      email.campaign.kind === 'SYSTEM' ? accountMailTransport() : await transportFor(email.sender);
    handedOver = true;
    info = await transport.sendMail({
      from: {
        name: email.sender.displayName || env.ETHEREAL_FROM_NAME,
        address: email.sender.email,
      },
      to: email.recipient,
      subject: email.subject,
      ...content.message,
      attachments,
      messageId: messageIdFor(email.id, email.sender.email),
      headers: {
        [EMAIL_ID_HEADER]: email.id,
        [CAMPAIGN_ID_HEADER]: email.campaignId,
        ...content.headers,
      },
    });
  } catch (error) {
    const code = smtpResponseCode(error);
    const failure = handedOver ? classifySendFailure(error) : 'not_sent';
    // 5xx is permanent: retrying cannot help, so fail now instead of burning attempts.
    const permanent = failure === 'rejected';
    // The server may have the message: only the user may send it again.
    const unknown = failure === 'unknown';
    const noRetry = permanent || unknown;
    const finalAttempt = noRetry || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const status = finalAttempt ? 'FAILED' : 'SCHEDULED';
    const cause = error instanceof Error ? error.message.slice(0, 500) : 'Unknown delivery error';
    const message = unknown ? UNCONFIRMED_MESSAGE : cause;
    const reply = serverReply(error) || cause;
    await recordEmailEvent(email.id, 'server_reply', unknown ? `${message} (${reply})` : reply, {
      ...(code ? { code } : {}),
      attempt: job.attemptsMade + 1,
      willRetry: !finalAttempt,
    });
    // A retry must pass through admission again: the failed attempt used its slot.
    await job.updateData({ emailId: email.id });
    await prisma.email.update({
      where: { id: email.id },
      data: { status, processingStartedAt: null, errorMessage: message },
    });
    // An attempt that certainly sent nothing gives its quota back; an unknown one
    // stays charged. A retry re-reserves with the same email ID: no double charge.
    if (!unknown) {
      await releaseQuota([{ ...email, emailId: email.id }]).catch(() => undefined);
      await releaseDaily([email.id]).catch(() => undefined);
    }
    increment(finalAttempt ? 'emails_failed_total' : 'emails_retried_total');
    publishEvent(email.userId, {
      type: 'email.status',
      emailId: email.id,
      campaignId: email.campaignId,
      status,
      at: new Date().toISOString(),
    });
    syncSearch(email.id);
    if (permanent && BOUNCE_CODES.has(code)) {
      await prisma.email.update({ where: { id: email.id }, data: { bouncedAt: new Date() } });
      // Hard bounce: never mail this address again. Cancels its other pending emails.
      await suppressRecipient(email.userId, email.recipient, 'BOUNCE', message).catch((cause) =>
        logger.warn({ event: 'suppression.bounce_failed', emailId: email.id, err: cause }),
      );
      increment('emails_bounced_total');
      inBackground(
        emitWebhook(email.userId, 'email.bounced', {
          emailId: email.id,
          campaignId: email.campaignId,
          recipient: email.recipient,
        }),
        'email.bounced_event',
      );
      await applyBounceProtection(email.campaignId);
      await checkBounceSpike(email.senderId).catch((cause) =>
        logger.warn({ event: 'sender.bounce_check_failed', emailId: email.id, err: cause }),
      );
    } else {
      // A bad address is not the mailbox's fault; every other failed attempt is.
      await noteSendFailure(email.senderId, message).catch((cause) =>
        logger.warn({ event: 'sender.failure_count_failed', emailId: email.id, err: cause }),
      );
    }
    if (finalAttempt) {
      if (email.campaignLeadId) {
        await stopLeads({ id: email.campaignLeadId }, 'STOPPED', 'The email could not be sent.');
      }
      await completeIfDone(email.campaignId);
    }
    logger.warn({
      event: finalAttempt ? 'email.failed' : 'email.retry',
      emailId: email.id,
      err: error,
    });
    throw noRetry ? new UnrecoverableError(message) : error;
  }

  // 5. Bookkeeping. Receipt first, then PostgreSQL; see finalizeSent.
  await redis.set(keys.deliveryReceipt(email.id), info.messageId, 'EX', RECEIPT_TTL_SECONDS);
  await recordEmailEvent(
    email.id,
    'server_reply',
    // Empty when the transport gives no reply line; the page then says it was accepted.
    serverReply(info),
    { messageId: info.messageId },
  );
  const previewUrl =
    // The preview page of account mail shows a working link: it stays out of the logs.
    env.DELIVERY_TRANSPORT === 'smtp' && email.campaign.kind !== 'SYSTEM'
      ? nodemailer.getTestMessageUrl(
          info as unknown as Parameters<typeof nodemailer.getTestMessageUrl>[0],
        )
      : false;
  await finalizeSent(email, info.messageId, previewUrl);
  await noteSendSuccess(email.senderId).catch((error) =>
    logger.warn({ event: 'sender.failure_reset_failed', emailId: email.id, err: error }),
  );
}

export function createDeliveryWorker() {
  const worker = new Worker<DeliveryJobData, void, 'deliver'>(EMAIL_QUEUE, processDelivery, {
    connection: redis,
    autorun: false,
    concurrency: env.WORKER_CONCURRENCY,
    // The lock is renewed every lockDuration/2 while a job runs, so a short
    // lock detects a crashed worker fast without limiting slow SMTP calls.
    lockDuration: 30_000,
    maxStalledCount: 2,
  });
  worker.on('stalled', (jobId) => logger.warn({ event: 'email.stalled', jobId }));
  worker.on('error', (error) => logger.error({ event: 'worker.error', err: error }));
  return worker;
}

export function createSearchSyncWorker() {
  const worker = new Worker<{ emailIds: string[] }, void, 'sync'>(
    SEARCH_SYNC_QUEUE,
    async (job) => syncEmailsById(job.data.emailIds),
    { connection: redis, autorun: false, concurrency: 2 },
  );
  worker.on('failed', (job, error) =>
    logger.warn({
      event: 'search.sync_failed',
      jobId: job?.id,
      attempts: job?.attemptsMade,
      err: error,
    }),
  );
  worker.on('error', (error) => logger.error({ event: 'search_worker.error', err: error }));
  return worker;
}
