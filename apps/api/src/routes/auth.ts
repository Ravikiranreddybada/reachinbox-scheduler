import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { SignJWT, jwtVerify } from 'jose';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { HttpError } from '../http/errors.js';
import { redisRateLimit } from '../http/rateLimit.js';
import {
  assertStillAllowed,
  issueSession,
  requireAuth,
  revokeSession,
  sessionCookieOptions,
  WORKSPACE_COOKIE,
} from '../lib/auth.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { prisma } from '../lib/infra.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { z } from 'zod';
import { logger } from '../lib/logger.js';
import { claimAccount } from '../services/accountClaim.js';
import { inBackground } from '../services/activity.js';
import { joinInvited } from '../services/workspaceInvites.js';
import {
  isEmailCheckToken,
  requestEmailCheck,
  requestReset,
  resetPassword,
  systemMailEnabled,
} from '../services/passwordReset.js';

const router = Router();
const key = new TextEncoder().encode(env.SESSION_SECRET);
const OAUTH_STATE_TTL = '10m';
const slackRedirect =
  env.SLACK_REDIRECT_URI || `http://localhost:${env.API_PORT}/auth/slack/callback`;

interface SlackOAuthResponse {
  ok: boolean;
  error?: string;
  team?: { id?: string; name?: string };
  incoming_webhook?: { url?: string; channel?: string; channel_id?: string };
  access_token?: string;
}

const google =
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? new OAuth2Client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, env.GOOGLE_CALLBACK_URL)
    : null;

function signState(claims: Record<string, string>) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(OAUTH_STATE_TTL)
    .sign(key);
}

/** OAuth failures land back on the dashboard with a reason instead of a bare text page. */
function backToApp(params: Record<string, string>) {
  return `${env.WEB_ORIGIN}/?${new URLSearchParams(params).toString()}`;
}

router.get(
  '/google',
  asyncHandler(async (_req, res) => {
    if (!google) {
      return res.redirect(backToApp({ auth_error: 'google_not_configured' }));
    }
    const nonce = randomUUID();
    const state = await signState({ intent: 'google-login', nonce });
    // The nonce cookie binds the state to this browser (login CSRF protection).
    res.cookie('google_oauth_nonce', nonce, { ...sessionCookieOptions, maxAge: 10 * 60 * 1000 });
    res.redirect(
      google.generateAuthUrl({
        access_type: 'online',
        scope: ['openid', 'email', 'profile'],
        state,
        prompt: 'select_account',
      }),
    );
  }),
);

router.get('/google/callback', async (req, res) => {
  res.clearCookie('google_oauth_nonce', { ...sessionCookieOptions, maxAge: undefined });
  try {
    if (!google || typeof req.query.code !== 'string' || typeof req.query.state !== 'string') {
      throw new Error('Invalid OAuth callback');
    }
    const { payload } = await jwtVerify(req.query.state, key);
    if (
      payload.intent !== 'google-login' ||
      typeof payload.nonce !== 'string' ||
      payload.nonce !== req.cookies?.google_oauth_nonce
    ) {
      throw new Error('Invalid OAuth state');
    }
    const { tokens } = await google.getToken(req.query.code);
    if (!tokens.id_token) throw new Error('Google did not return an ID token');
    const ticket = await google.verifyIdToken({
      idToken: tokens.id_token,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const profile = ticket.getPayload();
    if (!profile?.sub || !profile.email || !profile.email_verified) {
      throw new Error('Google account email is missing or not verified');
    }
    const name = profile.name || profile.email.split('@')[0]!;
    const email = profile.email.toLowerCase();
    const select = { id: true, googleId: true, avatarUrl: true };
    // The Google ID first: a changed address must not lead to another person's account.
    const existing =
      (await prisma.user.findUnique({ where: { googleId: profile.sub }, select })) ??
      (await prisma.user.findUnique({ where: { email }, select }));
    // Google proves who owns this address. Whatever was set up before that proves nothing.
    const claimedAt =
      existing && existing.googleId !== profile.sub ? await claimAccount(existing.id) : 0;
    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            googleId: profile.sub,
            // A photo and a name that the person set in Settings stay.
            ...(existing.avatarUrl?.startsWith('data:') ? {} : { avatarUrl: profile.picture }),
          },
        })
      : await prisma.user.create({
          data: { googleId: profile.sub, email, name, avatarUrl: profile.picture },
        });
    // An invite stays open until the next sign-in, so a failure must not stop this one.
    await joinInvited(user, email).catch((error) =>
      logger.warn({ event: 'invite.join_failed', userId: user.id, err: error }),
    );
    logger.info({ event: 'auth.login', userId: user.id });
    res
      .cookie(
        'session',
        await issueSession(user.id, Math.max(Date.now(), claimedAt + 1)),
        sessionCookieOptions,
      )
      .redirect(`${env.WEB_ORIGIN}/`);
  } catch (error) {
    logger.warn({ event: 'auth.login_failed', err: error });
    res.redirect(backToApp({ auth_error: 'google_failed' }));
  }
});

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
});

const signup = credentials.extend({
  name: z.string().trim().min(1, 'Enter your name.').max(120),
});

const login = credentials.extend({ confirm: z.string().max(2000).optional() });

const attemptLimit = redisRateLimit({
  bucket: 'login',
  limit: 10,
  windowMs: 60_000,
  subject: (req) => req.ip ?? 'ip',
});

function readForm<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Check the form and try again.');
}

/** One message for an unknown address and a wrong password, so neither is revealed. */
router.post(
  '/login',
  attemptLimit,
  asyncHandler(async (req, res) => {
    const { email, password, confirm } = readForm(login, req.body);
    // Taken before the password is read. If sessions end during the slow check, this one ends too.
    const startedAt = Date.now();
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !user.passwordHash && !user.ownerId) {
      throw new HttpError(401, 'This account uses Google sign-in. Use "Log In with Google".');
    }
    if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      throw new HttpError(401, 'Incorrect email or password.');
    }
    // Without account mail nobody could get the link, so nobody is asked for it.
    if (user.awaitingEmailCheck && systemMailEnabled) {
      if (!confirm || !(await isEmailCheckToken(confirm, user.id))) {
        await requestEmailCheck(user);
        throw new HttpError(
          403,
          'Confirm your email first. Open the link we sent you, then log in there.',
          'EMAIL_NOT_VERIFIED',
        );
      }
      // The link proves the address only once, so the invites come first: a failure can be repeated.
      await joinInvited(user, user.email);
      await prisma.user.update({ where: { id: user.id }, data: { awaitingEmailCheck: false } });
    }
    logger.info({ event: 'auth.login', userId: user.id });
    res
      .cookie('session', await issueSession(user.id, startedAt), sessionCookieOptions)
      .json({ ok: true });
  }),
);

router.post(
  '/signup',
  attemptLimit,
  asyncHandler(async (req, res) => {
    const { name, email, password } = readForm(signup, req.body);
    const user = await prisma.user
      .create({
        data: {
          name,
          email,
          passwordHash: await hashPassword(password),
          awaitingEmailCheck: systemMailEnabled,
        },
      })
      .catch((error) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new HttpError(409, 'An account with this email exists. Log in instead.');
        }
        throw error;
      });
    logger.info({ event: 'auth.signup', userId: user.id });
    if (user.awaitingEmailCheck) {
      await requestEmailCheck(user);
      return void res.status(202).json({ verify: true });
    }
    res
      .cookie('session', await issueSession(user.id), sessionCookieOptions)
      .status(201)
      .json({ ok: true });
  }),
);

const resetLimit = redisRateLimit({
  bucket: 'password-reset',
  limit: 3,
  windowMs: 60 * 60_000,
  subject: (req) =>
    String((req.body as { email?: unknown })?.email ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 254),
});

/** What the sign-in page can offer. No session needed. */
router.get('/options', (_req, res) => res.json({ passwordReset: systemMailEnabled }));

/** The answer is the same for an unknown address, so it does not show who has an account. */
router.post(
  '/forgot',
  attemptLimit,
  resetLimit,
  asyncHandler(async (req, res) => {
    const { email } = readForm(credentials.pick({ email: true }), req.body);
    if (!systemMailEnabled) {
      throw new HttpError(503, 'This server cannot send account email yet.', 'MAIL_NOT_CONFIGURED');
    }
    inBackground(requestReset(email), 'auth.reset_request');
    res.status(202).json({ ok: true });
  }),
);

router.post(
  '/reset',
  attemptLimit,
  asyncHandler(async (req, res) => {
    const form = credentials
      .pick({ password: true })
      .extend({ token: z.string().min(20).max(2000) });
    const { token, password } = readForm(form, req.body);
    const user = await resetPassword(token, password);
    await joinInvited(user, user.email).catch((error) =>
      logger.warn({ event: 'invite.join_failed', userId: user.id, err: error }),
    );
    logger.info({ event: 'auth.password_reset' });
    res.json({ ok: true });
  }),
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.accountId! },
      select: {
        id: true,
        email: true,
        name: true,
        avatarUrl: true,
      },
    });
    if (!user) return res.status(401).json({ error: 'User not found' });
    // Slack belongs to the active workspace, the profile to the person.
    const slackConnection = await prisma.slackConnection.findUnique({
      where: { userId: req.userId! },
      select: { teamName: true, channelName: true, connectedAt: true },
    });
    res.json({ user: { ...user, slackConnection, workspaceId: req.userId } });
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    await revokeSession(req.cookies?.session);
    res
      .clearCookie('session', { ...sessionCookieOptions, maxAge: undefined })
      .clearCookie(WORKSPACE_COOKIE, { ...sessionCookieOptions, maxAge: undefined })
      .status(204)
      .end();
  }),
);

router.get(
  '/slack',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!env.SLACK_CLIENT_ID || !env.SLACK_CLIENT_SECRET) {
      return res.status(503).json({ error: 'Slack OAuth is not configured' });
    }
    const state = await signState({ intent: 'slack-connect', userId: req.userId! });
    const url = new URL('https://slack.com/oauth/v2/authorize');
    url.search = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      scope: 'incoming-webhook',
      redirect_uri: slackRedirect,
      state,
    }).toString();
    res.redirect(url.toString());
  }),
);

router.get('/slack/callback', requireAuth, async (req, res) => {
  try {
    if (typeof req.query.error === 'string') throw new Error(req.query.error);
    if (typeof req.query.code !== 'string' || typeof req.query.state !== 'string') {
      throw new Error('Invalid Slack callback');
    }
    const { payload } = await jwtVerify(req.query.state, key);
    if (payload.intent !== 'slack-connect' || payload.userId !== req.userId) {
      throw new Error('Invalid OAuth state');
    }
    const response = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: req.query.code,
        client_id: env.SLACK_CLIENT_ID!,
        client_secret: env.SLACK_CLIENT_SECRET!,
        redirect_uri: slackRedirect,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const result = (await response.json()) as SlackOAuthResponse;
    const webhook = result.incoming_webhook;
    if (!result.ok || !webhook?.url) {
      throw new Error(result.error || 'Slack did not grant an incoming webhook');
    }
    const record = {
      teamId: result.team?.id ?? 'unknown',
      teamName: result.team?.name,
      channelName: webhook.channel,
      webhookUrl: encryptSecret(webhook.url),
      accessToken: result.access_token ? encryptSecret(result.access_token) : null,
    };
    await assertStillAllowed(req);
    await prisma.slackConnection.upsert({
      where: { userId: req.userId! },
      update: { ...record, connectedAt: new Date() },
      create: { userId: req.userId!, ...record },
    });
    logger.info({ event: 'slack.connected', userId: req.userId, teamId: record.teamId });
    res.redirect(backToApp({ slack: 'connected' }));
  } catch (error) {
    logger.warn({ event: 'slack.connect_failed', userId: req.userId, err: error });
    res.redirect(backToApp({ slack_error: 'slack_failed' }));
  }
});

router.delete(
  '/slack',
  requireAuth,
  asyncHandler(async (req, res) => {
    const connection = await prisma.slackConnection.findUnique({ where: { userId: req.userId! } });
    if (connection?.accessToken) {
      // Revoking the token also disables the incoming webhook it created. A
      // revoke failure must not trap the user: the local record is removed
      // either way, so no further notifications are sent.
      try {
        const response = await fetch('https://slack.com/api/auth.revoke', {
          method: 'POST',
          headers: { Authorization: `Bearer ${decryptSecret(connection.accessToken)}` },
          signal: AbortSignal.timeout(10_000),
        });
        const result = (await response.json()) as { ok?: boolean; error?: string };
        if (!result.ok) logger.warn({ event: 'slack.revoke_failed', reason: result.error });
      } catch (error) {
        logger.warn({ event: 'slack.revoke_failed', err: error });
      }
    }
    await prisma.slackConnection.deleteMany({ where: { userId: req.userId! } });
    logger.info({ event: 'slack.disconnected', userId: req.userId });
    res.status(204).end();
  }),
);

export default router;
