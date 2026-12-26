import type { Email } from '@prisma/client';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { systemMailRoute } from '../domain/systemMail.js';
import { HttpError } from '../http/errors.js';
import { endSessions } from '../lib/auth.js';
import { prisma, redis } from '../lib/infra.js';
import { hashPassword } from '../lib/password.js';
import { enqueueDeliveries } from '../queues/emailQueue.js';

/**
 * Account mail belongs to one tenant that nobody can sign in to, so it uses the
 * normal delivery path and never shows in the lists of a customer. A migration adds it.
 */
const SYSTEM_USER = 'system';
const PLACEHOLDER = '{{resetLink}}';
const key = new TextEncoder().encode(env.SESSION_SECRET);
const systemFrom = systemMailRoute(env)?.from;
export const systemMailEnabled = Boolean(systemFrom);

const BODY = `<p>Someone asked to reset the password of this account.</p>
<p><a href="${PLACEHOLDER}">Choose a new password</a></p>
<p>The link works for one hour and one time. If you did not ask for it, ignore this email.</p>`;

const CHECK_PLACEHOLDER = '{{verifyLink}}';
const CHECK_BODY = `<p>Someone made a SupMail account with this address.</p>
<p><a href="${CHECK_PLACEHOLDER}">Confirm it and log in</a></p>
<p>The link works for one day and asks for the password of the account. If you did not sign up, ignore this email.</p>`;

/** Changes with the password, so a used link stops working. */
const fingerprint = (passwordHash: string | null) =>
  createHash('sha256')
    .update(passwordHash ?? 'none')
    .digest('base64url')
    .slice(0, 22);

export async function resetToken(user: { id: string; passwordHash: string | null }) {
  return new SignJWT({ use: 'password-reset', fp: fingerprint(user.passwordHash) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
}

/** Queues the email when the account exists. The caller gives the same answer in both cases. */
export async function requestReset(address: string): Promise<void> {
  const user = await prisma.user.findFirst({
    where: { email: address, ownerId: null, id: { not: SYSTEM_USER } },
    select: { id: true },
  });
  if (!user) return;
  await queueAccountMail(address, {
    key: 'system:password-reset',
    name: 'Password reset',
    subject: 'Reset your password',
    body: BODY,
  });
}

/** One link each few minutes, however often the sign-in form is sent. */
export async function requestEmailCheck(user: { id: string; email: string }): Promise<void> {
  const first = await redis.set(`email-check:${user.id}`, '1', 'EX', 300, 'NX');
  if (!first) return;
  await queueAccountMail(user.email, {
    key: 'system:email-check',
    name: 'Email check',
    subject: 'Confirm your email address',
    body: CHECK_BODY,
  });
}

/**
 * The link alone is not enough: the sign-in form also asks for the password, so
 * a person who opens a link they did not ask for confirms nothing.
 */
export const emailCheckToken = (userId: string) =>
  new SignJWT({ use: 'email-check' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('24h')
    .sign(key);

export async function isEmailCheckToken(token: string, userId: string): Promise<boolean> {
  return jwtVerify(token, key, { algorithms: ['HS256'], subject: userId })
    .then(({ payload }) => payload.use === 'email-check')
    .catch(() => false);
}

/** Queues one account email. Returns the address it leaves from, or null without a mail server. */
export async function queueAccountMail(
  address: string,
  mail: { key: string; name: string; subject: string; body: string; idempotencyKey?: string },
): Promise<string | null> {
  if (!systemFrom) return null;
  await prisma.sender.createMany({
    data: [{ userId: SYSTEM_USER, email: systemFrom, displayName: env.ETHEREAL_FROM_NAME }],
    skipDuplicates: true,
  });
  await prisma.campaign.createMany({
    data: [
      {
        userId: SYSTEM_USER,
        idempotencyKey: mail.key,
        payloadHash: 'system',
        kind: 'SYSTEM',
        name: mail.name,
        body: mail.idempotencyKey ? '' : mail.body,
      },
    ],
    skipDuplicates: true,
  });
  const [sender, campaign] = await Promise.all([
    prisma.sender.findUniqueOrThrow({
      where: { userId_email: { userId: SYSTEM_USER, email: systemFrom } },
    }),
    prisma.campaign.findUniqueOrThrow({
      where: { userId_idempotencyKey: { userId: SYSTEM_USER, idempotencyKey: mail.key } },
    }),
  ]);
  const email = await prisma.email.create({
    data: {
      userId: SYSTEM_USER,
      senderId: sender.id,
      campaignId: campaign.id,
      recipient: address,
      subject: mail.subject,
      // Mail with its own key is written for one person. The rest shares the campaign's text.
      ...(mail.idempotencyKey ? { body: mail.body } : {}),
      scheduledAt: new Date(),
      idempotencyKey: mail.idempotencyKey ?? randomUUID(),
    },
  });
  await enqueueDeliveries([email]);
  return systemFrom;
}

/** The link is made at the moment of sending, so no usable token is ever stored. */
export async function fillSystemBody(
  email: Pick<Email, 'recipient'>,
  body: string,
): Promise<string> {
  const check = body.includes(CHECK_PLACEHOLDER);
  if (!check && !body.includes(PLACEHOLDER)) return body;
  const user = await prisma.user.findUniqueOrThrow({ where: { email: email.recipient } });
  // After "#", so the token never reaches a web server log.
  const link = check
    ? `${env.WEB_ORIGIN}/signin#verify=${await emailCheckToken(user.id)}`
    : `${env.WEB_ORIGIN}/reset-password#${await resetToken(user)}`;
  return body.replaceAll(check ? CHECK_PLACEHOLDER : PLACEHOLDER, link);
}

/** Returns the account. The link went to its address, so the address is proven. */
export async function resetPassword(
  token: string,
  password: string,
): Promise<{ id: string; email: string }> {
  const invalid = () =>
    new HttpError(400, 'This link is not valid any more. Ask for a new one.', 'RESET_LINK_INVALID');
  const { payload } = await jwtVerify(token, key, { algorithms: ['HS256'] }).catch(() => {
    throw invalid();
  });
  if (payload.use !== 'password-reset' || !payload.sub) throw invalid();
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user || payload.fp !== fingerprint(user.passwordHash)) throw invalid();
  // Compare and set: two requests with one link change the password once.
  const passwordHash = await hashPassword(password);
  // One transaction: a new password always means the old keys are gone too.
  await prisma.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash },
      // The link reached this address, so the address is proved as well.
      data: { passwordHash, awaitingEmailCheck: false },
    });
    if (!changed.count) throw invalid();
    // Keys do not depend on the password, so they would outlive the reset.
    await tx.apiKey.deleteMany({ where: { createdById: user.id } });
  });
  await endSessions(user.id);
  return { id: user.id, email: user.email };
}
