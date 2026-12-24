import { Router } from 'express';
import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { requireAuth, sessionCookieOptions } from '../lib/auth.js';
import { encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { logger } from '../lib/logger.js';
import { atLeast, ROLE_DENIED } from '../lib/roles.js';
import {
  finishMicrosoftLogin,
  MICROSOFT_HOSTS,
  microsoftEnabled,
  microsoftLoginUrl,
} from '../services/microsoft.js';
import { verifyMicrosoftSmtp } from '../services/transports.js';

/** Connects an Outlook mailbox. The PKCE verifier stays in a cookie of this browser. */
const router = Router();
const COOKIE = 'microsoft_oauth_verifier';
const key = new TextEncoder().encode(env.SESSION_SECRET);
const back = (params: Record<string, string>) =>
  `${env.WEB_ORIGIN}/email-accounts?${new URLSearchParams(params)}`;

router.use(requireAuth);
// Connecting a mailbox changes the workspace, so a viewer may not start or finish it.
router.use((req, res, next) => {
  if (atLeast(req.role!, 'MEMBER')) return next();
  res.redirect(back({ connect_error: ROLE_DENIED }));
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    if (!microsoftEnabled) {
      return res.redirect(
        back({ connect_error: 'Microsoft sign-in is not set up on this server.' }),
      );
    }
    const verifier = randomBytes(32).toString('base64url');
    const state = await new SignJWT({ intent: 'microsoft-connect', userId: req.userId! })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(key);
    res.cookie(COOKIE, verifier, { ...sessionCookieOptions, maxAge: 10 * 60_000 });
    res.redirect(
      microsoftLoginUrl(state, createHash('sha256').update(verifier).digest('base64url')),
    );
  }),
);

router.get('/callback', async (req, res) => {
  const verifier = req.cookies?.[COOKIE] as string | undefined;
  res.clearCookie(COOKIE, { ...sessionCookieOptions, maxAge: undefined });
  try {
    const { code, state } = req.query;
    if (typeof code !== 'string' || typeof state !== 'string' || !verifier) {
      throw new Error('Invalid Microsoft callback');
    }
    const { payload } = await jwtVerify(state, key);
    if (payload.intent !== 'microsoft-connect' || payload.userId !== req.userId) {
      throw new Error('Invalid OAuth state');
    }
    const login = await finishMicrosoftLogin(code, verifier);
    await verifyMicrosoftSmtp(login.email, login.accessToken);
    const connection = {
      oauthProvider: 'microsoft',
      oauthRefreshToken: encryptSecret(login.refreshToken),
      smtpHost: MICROSOFT_HOSTS.smtp,
      smtpPort: 587,
      smtpUser: login.email,
      smtpPassword: null,
      imapHost: MICROSOFT_HOSTS.imap,
      imapPort: 993,
      imapUser: login.email,
      imapPassword: null,
      imapError: null,
    };
    const userId = req.userId!;
    await prisma.sender.upsert({
      where: { userId_email: { userId, email: login.email } },
      create: { userId, email: login.email, displayName: login.name || null, ...connection },
      update: connection,
    });
    logger.info({ event: 'sender.microsoft_connected', userId });
    res.redirect(back({ connected: login.email }));
  } catch (error) {
    logger.warn({ event: 'sender.microsoft_failed', userId: req.userId, err: error });
    res.redirect(
      back({
        connect_error:
          'Microsoft did not connect. Ask your administrator to allow SMTP AUTH for this mailbox, then try again.',
      }),
    );
  }
});

export default router;
