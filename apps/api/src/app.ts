import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { createBullBoard } from '@bull-board/api';
import { ExpressAdapter } from '@bull-board/express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { randomUUID } from 'node:crypto';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { streamEvents } from './events/stream.js';
import { asyncHandler } from './http/asyncHandler.js';
import { errorHandler, notFound } from './http/errors.js';
import { redisRateLimit } from './http/rateLimit.js';
import { securityHeaders, verifyRequestOrigin, webOrigins } from './http/security.js';
import { version } from './lib/version.js';
import { TEST_MODE } from './services/senderRule.js';
import { requireApiKey, requireAuth, requireAuthOrKey } from './lib/auth.js';
import { elastic, prisma, redis } from './lib/infra.js';
import { logger } from './lib/logger.js';
import { renderMetrics } from './observability/prometheus.js';
import { emailQueue, searchSyncQueue } from './queues/emailQueue.js';
import { webhookQueue } from './services/activity.js';
import attachmentRoutes from './routes/attachments.js';
import authRoutes from './routes/auth.js';
import campaignRoutes from './routes/campaigns.js';
import emailRoutes from './routes/emails.js';
import leadListRoutes from './routes/leadLists.js';
import pushRoutes from './routes/push.js';
import mcpRoutes from './routes/mcp.js';
import hubspotRoutes from './routes/hubspot.js';
import leadRoutes from './routes/leads.js';
import aiRoutes from './routes/ai.js';
import aiColumnRoutes from './routes/aiColumns.js';
import leadSheetRoutes from './routes/leadSheets.js';
import { taskQueue } from './queues/taskQueue.js';
import apiKeyRoutes from './routes/apiKeys.js';
import blocklistRoutes from './routes/blocklist.js';
import { analyticsRoutes, homeRoutes, notificationRoutes } from './routes/insights.js';
import {
  savedSearchRoutes,
  scheduleTemplateRoutes,
  signatureRoutes,
  templateRoutes,
} from './routes/library.js';
import { googleMailboxRoutes, microsoftRoutes } from './routes/mailboxOAuth.js';
import placementRoutes from './routes/placement.js';
import threadRoutes from './routes/threads.js';
import trackRoutes from './routes/track.js';
import webhookRoutes from './routes/webhooks.js';
import websiteRoutes from './routes/websites.js';
import { accountRoutes, workspaceRoutes } from './routes/workspaces.js';
import auditRoutes from './routes/audit.js';
import commandRoutes from './routes/commands.js';
import dealRoutes from './routes/deals.js';
import moveInRoutes from './routes/moveIn.js';
import aiRunRoutes from './routes/aiRuns.js';
import knowledgeRoutes from './routes/knowledge.js';
import replyDraftRoutes from './routes/replyDrafts.js';
import queueRoutes from './routes/queue.js';
import { auditWrites } from './services/audit.js';
import senderRoutes from './routes/senders.js';
import suppressionRoutes from './routes/suppressions.js';
import unsubscribeRoutes from './routes/unsubscribe.js';

/** Builds the HTTP application without binding a port, so tests can mount it. */
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && incoming.length <= 128 ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
    }),
  );
  app.use(securityHeaders);
  app.use(cors({ origin: webOrigins, credentials: true, exposedHeaders: ['X-Request-Id'] }));
  // 5,000 recipients x 254 bytes plus a 100 KB body fit comfortably in 2 MB.
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());
  app.use(verifyRequestOrigin);

  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const timed = async (check: () => Promise<unknown>) => {
        const started = performance.now();
        try {
          await Promise.race([
            check(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2_000)),
          ]);
          return { status: 'ok', latencyMs: Math.round(performance.now() - started) };
        } catch {
          return { status: 'error', latencyMs: Math.round(performance.now() - started) };
        }
      };
      const [database, cache, search] = await Promise.all([
        timed(() => prisma.$queryRaw`SELECT 1`),
        timed(() => redis.ping()),
        // SEARCH_ENABLED=false (the Oracle server runs no Elasticsearch): report it off, do not ping.
        env.SEARCH_ENABLED ? timed(() => elastic.ping()) : { status: 'off', latencyMs: 0 },
      ]);
      // Search is a projection: its outage degrades the service but does not stop delivery.
      const ready = database.status === 'ok' && cache.status === 'ok';
      const searchFine = search.status === 'ok' || search.status === 'off';
      res.status(ready ? 200 : 503).json({
        status: ready ? (searchFine ? 'ok' : 'degraded') : 'unavailable',
        checks: { database, redis: cache, search },
        version,
      });
    }),
  );

  app.get(
    '/metrics',
    asyncHandler(async (req, res) => {
      if (env.METRICS_TOKEN && req.get('authorization') !== `Bearer ${env.METRICS_TOKEN}`) {
        return res.status(401).end();
      }
      res.type('text/plain; version=0.0.4').send(await renderMetrics());
    }),
  );

  const perUser = (req: express.Request) => req.userId ?? req.ip ?? 'anonymous';
  // Strict per-IP limit on OAuth entry points; a generous one for session reads,
  // which the dashboard calls on every refresh.
  app.use(
    ['/auth/google', '/auth/slack'],
    redisRateLimit({
      bucket: 'oauth',
      limit: 30,
      windowMs: 60_000,
      subject: (req) => req.ip ?? 'ip',
    }),
  );
  // Connect a mailbox by OAuth. Mounted before '/auth', which holds the sign-in routes.
  for (const [path, routes] of [
    ['/auth/microsoft', microsoftRoutes],
    ['/auth/google-mailbox', googleMailboxRoutes],
  ] as const) {
    app.use(
      path,
      redisRateLimit({
        bucket: 'oauth',
        limit: 30,
        windowMs: 60_000,
        subject: (req) => req.ip ?? 'ip',
      }),
      routes,
    );
  }
  app.use(
    '/auth',
    redisRateLimit({
      bucket: 'auth',
      limit: 600,
      windowMs: 60_000,
      subject: (req) => req.ip ?? 'ip',
    }),
    authRoutes,
  );
  app.get('/api/events', requireAuth, streamEvents);
  app.use(
    '/api/emails',
    requireAuth,
    redisRateLimit({ bucket: 'emails', limit: 240, windowMs: 60_000, subject: perUser }),
    emailRoutes,
  );
  app.use(
    '/api/attachments',
    requireAuth,
    redisRateLimit({ bucket: 'attachments', limit: 60, windowMs: 60_000, subject: perUser }),
    attachmentRoutes,
  );
  app.use(
    '/api/senders',
    requireAuth,
    redisRateLimit({ bucket: 'senders', limit: 60, windowMs: 60_000, subject: perUser }),
    auditWrites('mailbox'),
    senderRoutes,
  );
  app.use(
    '/api/suppressions',
    requireAuth,
    redisRateLimit({ bucket: 'suppressions', limit: 120, windowMs: 60_000, subject: perUser }),
    auditWrites('suppression'),
    suppressionRoutes,
  );
  app.use(
    '/t',
    redisRateLimit({
      bucket: 'track',
      limit: 600,
      windowMs: 60_000,
      subject: (req) => req.ip ?? 'ip',
    }),
    trackRoutes,
  );
  // Public: the signed token in the URL is the credential.
  app.use(
    '/unsubscribe',
    redisRateLimit({
      bucket: 'unsubscribe',
      limit: 60,
      windowMs: 60_000,
      subject: (req) => req.ip ?? 'ip',
    }),
    unsubscribeRoutes,
  );
  // Effective delivery policy, so the dashboard shows real limits, not marketing copy.
  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({
      minSendIntervalMs: env.MIN_SEND_INTERVAL_MS,
      maxEmailsPerHourPerSender: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
      maxEmailsPerHourPerWorkspace: env.MAX_EMAILS_PER_HOUR_PER_TENANT,
      maxEmailsPerHourGlobal: env.MAX_EMAILS_PER_HOUR_GLOBAL,
      workerConcurrency: env.WORKER_CONCURRENCY,
      maxAttempts: 5,
      deliveryTransport: env.DELIVERY_TRANSPORT,
      testMode: TEST_MODE,
    });
  });
  app.use(
    '/api/campaigns',
    requireAuthOrKey,
    redisRateLimit({ bucket: 'campaigns', limit: 120, windowMs: 60_000, subject: perUser }),
    auditWrites('campaign'),
    campaignRoutes,
  );

  // MCP (E03): API keys only. Each tool calls the API again with the same key.
  app.use(
    '/mcp',
    requireApiKey,
    redisRateLimit({ bucket: 'mcp', limit: 120, windowMs: 60_000, subject: perUser }),
    mcpRoutes,
  );

  // What an API key may use. Everything else needs a signed-in person.
  const KEY_PATHS = new Set([
    'leads',
    'lead-lists',
    'threads',
    'analytics',
    'blocklist',
    'knowledge',
    'reply-drafts',
    'deals',
  ]);
  // Writes below these paths go to the audit log under this name.
  const AUDITED: Record<string, string> = {
    'api-keys': 'api_key',
    webhooks: 'webhook',
    blocklist: 'blocked_domain',
    knowledge: 'knowledge',
    deals: 'deal',
    'reply-drafts': 'reply_draft',
    hubspot: 'hubspot',
    commands: 'command',
    'move-in': 'move_in',
  };
  for (const [path, routes] of [
    ['leads', leadRoutes],
    ['lead-lists', leadListRoutes],
    ['threads', threadRoutes],
    ['analytics', analyticsRoutes],
    ['home', homeRoutes],
    ['notifications', notificationRoutes],
    ['push', pushRoutes],
    ['hubspot', hubspotRoutes],
    ['templates', templateRoutes],
    ['signatures', signatureRoutes],
    ['saved-searches', savedSearchRoutes],
    ['blocklist', blocklistRoutes],
    ['webhooks', webhookRoutes],
    ['websites', websiteRoutes],
    ['placement-tests', placementRoutes],
    ['schedule-templates', scheduleTemplateRoutes],
    ['api-keys', apiKeyRoutes],
    ['workspaces', workspaceRoutes],
    ['account', accountRoutes],
    ['ai', aiRoutes],
    ['ai-runs', aiRunRoutes],
    ['ai-columns', aiColumnRoutes],
    ['lead-sheets', leadSheetRoutes],
    ['audit-log', auditRoutes],
    ['queue', queueRoutes],
    ['knowledge', knowledgeRoutes],
    ['reply-drafts', replyDraftRoutes],
    ['deals', dealRoutes],
    ['commands', commandRoutes],
    ['move-in', moveInRoutes],
  ] as const) {
    const audited = AUDITED[path];
    app.use(
      `/api/${path}`,
      KEY_PATHS.has(path) ? requireAuthOrKey : requireAuth,
      redisRateLimit({ bucket: path, limit: 240, windowMs: 60_000, subject: perUser }),
      ...(audited ? [auditWrites(audited)] : []),
      routes,
    );
  }

  const boardAdapter = new ExpressAdapter();
  boardAdapter.setBasePath('/admin/queues');
  createBullBoard({
    queues: [
      new BullMQAdapter(emailQueue),
      new BullMQAdapter(searchSyncQueue),
      new BullMQAdapter(webhookQueue),
      new BullMQAdapter(taskQueue),
    ],
    serverAdapter: boardAdapter,
  });
  const operatorEmails = new Set(
    env.BULL_BOARD_ADMIN_EMAILS.split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
  app.use(
    '/admin/queues',
    requireAuth,
    asyncHandler(async (req, res, next) => {
      const user = await prisma.user.findUnique({
        where: { id: req.accountId! },
        select: { email: true, googleId: true },
      });
      // Only Google sign-in proves that the address belongs to this person.
      if (!user?.googleId || !operatorEmails.has(user.email.toLowerCase())) {
        return res.status(403).send('Queue dashboard access is limited to configured operators.');
      }
      next();
    }),
    boardAdapter.getRouter(),
  );

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
