import { Router } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { assertStillAllowed, requireAuth, sessionCookieOptions } from '../lib/auth.js';
import { logger } from '../lib/logger.js';
import { atLeast } from '../lib/roles.js';
import {
  finishGoogleMailboxLogin,
  googleMailboxEnabled,
  googleMailboxLoginUrl,
} from '../services/googleMailbox.js';
import { type OAuthMailbox, saveOAuthMailbox } from '../services/mailboxAuth.js';
import { recordIncident } from '../services/mailboxHealth.js';
import {
  finishMicrosoftLogin,
  microsoftEnabled,
  microsoftLoginUrl,
} from '../services/microsoft.js';
import { verifyOAuthSmtp } from '../services/transports.js';

interface Flow {
  provider: OAuthMailbox;
  label: string;
  enabled: boolean;
  loginUrl: (state: string, challenge: string) => string;
  finish: (
    code: string,
    verifier: string,
  ) => Promise<{ email: string; name: string; accessToken: string; refreshToken: string }>;
}

const key = new TextEncoder().encode(env.SESSION_SECRET);
const back = (params: Record<string, string>) =>
  `${env.WEB_ORIGIN}/email-accounts?${new URLSearchParams(params)}`;

/**
 * Connects a mailbox by OAuth sign-in. The PKCE verifier stays in a cookie of
 * this browser, and the signed state names the workspace, so a callback opened
 * in another workspace or by another person is refused.
 */
function mailboxOAuthRouter(flow: Flow): Router {
  const router = Router();
  const cookie = `${flow.provider}_mailbox_verifier`;
  const intent = `${flow.provider}-connect`;
  router.use(requireAuth);
  // Connecting a mailbox changes the workspace, so a viewer may not start or finish it.
  router.use((req, res, next) => {
    if (atLeast(req.role!, 'MEMBER')) return next();
    res.redirect(back({ connect_error: 'role_denied' }));
  });

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      if (!flow.enabled) {
        return res.redirect(back({ connect_error: `${flow.provider}_mailbox_not_configured` }));
      }
      const verifier = randomBytes(32).toString('base64url');
      const state = await new SignJWT({ intent, userId: req.userId! })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('10m')
        .sign(key);
      res.cookie(cookie, verifier, { ...sessionCookieOptions, maxAge: 10 * 60_000 });
      res.redirect(flow.loginUrl(state, createHash('sha256').update(verifier).digest('base64url')));
    }),
  );

  router.get('/callback', async (req, res) => {
    const verifier = req.cookies?.[cookie] as string | undefined;
    res.clearCookie(cookie, { ...sessionCookieOptions, maxAge: undefined });
    try {
      const { code, state, error } = req.query;
      // The person pressed Cancel on the provider's page.
      if (error === 'access_denied') {
        return res.redirect(back({ connect_error: `${flow.provider}_mailbox_cancelled` }));
      }
      if (typeof code !== 'string' || typeof state !== 'string' || !verifier) {
        throw new Error(`Invalid ${flow.label} callback`);
      }
      const { payload } = await jwtVerify(state, key);
      if (payload.intent !== intent || payload.userId !== req.userId) {
        throw new Error('Invalid OAuth state');
      }
      const login = await flow.finish(code, verifier);
      await verifyOAuthSmtp(flow.provider, login.email, login.accessToken);
      await assertStillAllowed(req);
      const userId = req.userId!;
      const saved = await saveOAuthMailbox(userId, flow.provider, login);
      await recordIncident(
        saved.id,
        userId,
        'connection_ok',
        `Connected with ${flow.label} sign-in.`,
      );
      logger.info({ event: `sender.${flow.provider}_connected`, userId });
      res.redirect(
        back({ connected: login.email, ...(saved.quarantined ? { still_paused: '1' } : {}) }),
      );
    } catch (error) {
      logger.warn({ event: `sender.${flow.provider}_failed`, userId: req.userId, err: error });
      // Also when the sign-in worked but the mailbox did not accept SMTP with it.
      res.redirect(back({ connect_error: `${flow.provider}_mailbox_failed` }));
    }
  });
  return router;
}

export const microsoftRoutes = mailboxOAuthRouter({
  provider: 'microsoft',
  label: 'Microsoft',
  enabled: microsoftEnabled,
  loginUrl: microsoftLoginUrl,
  finish: finishMicrosoftLogin,
});

export const googleMailboxRoutes = mailboxOAuthRouter({
  provider: 'google',
  label: 'Google',
  enabled: googleMailboxEnabled,
  loginUrl: googleMailboxLoginUrl,
  finish: finishGoogleMailboxLogin,
});
