import type { Email } from '@prisma/client';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { systemMailRoute } from '../domain/systemMail.js';
import { HttpError } from '../http/errors.js';
import { endSessions } from '../lib/auth.js';
import { prisma } from '../lib/infra.js';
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
  if (!user || !systemFrom) return;
  await prisma.sender.createMany({
    data: [{ userId: SYSTEM_USER, email: systemFrom, displayName: env.ETHEREAL_FROM_NAME }],
    skipDuplicates: true,
  });
  await prisma.campaign.createMany({
    data: [
      {
        userId: SYSTEM_USER,
        idempotencyKey: 'system:password-reset',
        payloadHash: 'system',
        kind: 'SYSTEM',
        name: 'Password reset',
        body: BODY,
      },
    ],
    skipDuplicates: true,
  });
  const [sender, campaign] = await Promise.all([
    prisma.sender.findUniqueOrThrow({
      where: { userId_email: { userId: SYSTEM_USER, email: systemFrom } },
    }),
    prisma.campaign.findUniqueOrThrow({
      where: {
        userId_idempotencyKey: { userId: SYSTEM_USER, idempotencyKey: 'system:password-reset' },
      },
    }),
  ]);
  const email = await prisma.email.create({
    data: {
      userId: SYSTEM_USER,
      senderId: sender.id,
      campaignId: campaign.id,
      recipient: address,
      subject: 'Reset your password',
      scheduledAt: new Date(),
      idempotencyKey: randomUUID(),
    },
  });
  await enqueueDeliveries([email]);
}

/** The link is made at the moment of sending, so no usable token is ever stored. */
export async function fillSystemBody(
  email: Pick<Email, 'recipient'>,
  body: string,
): Promise<string> {
  if (!body.includes(PLACEHOLDER)) return body;
  const user = await prisma.user.findUniqueOrThrow({ where: { email: email.recipient } });
  // After "#", so the token never reaches a web server log.
  const link = `${env.WEB_ORIGIN}/reset-password#${await resetToken(user)}`;
  return body.replaceAll(PLACEHOLDER, link);
}

export async function resetPassword(token: string, password: string): Promise<void> {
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
      data: { passwordHash },
    });
    if (!changed.count) throw invalid();
    // Keys do not depend on the password, so they would outlive the reset.
    await tx.apiKey.deleteMany({ where: { createdById: user.id } });
  });
  await endSessions(user.id);
}
