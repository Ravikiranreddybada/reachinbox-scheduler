import { taskQueue } from './queues/taskQueue.js';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { closeEventStreams } from './events/stream.js';
import { elastic, prisma, redis } from './lib/infra.js';
import { installShutdown } from './lib/lifecycle.js';
import { logger } from './lib/logger.js';
import { emailQueue, searchSyncQueue } from './queues/emailQueue.js';
import { reconcileOnce, startReconcileLoop } from './services/recovery.js';
import { ensureQuotaState } from './services/quotaRecovery.js';
import { ensureSearchIndex } from './services/search.js';
import { webhookQueue } from './services/activity.js';
import { closeTransports } from './services/transports.js';
import { verifyDeliveryTransport } from './workers/emailWorker.js';
import { createWorkers } from './workers/startWorkers.js';

// Single-service hosting: the same process also runs the background workers.
const workers = env.RUN_WORKER ? createWorkers() : null;

const app = createApp();
const server = app.listen(env.API_PORT, () => {
  logger.info({ event: 'api.listening', port: env.API_PORT });
  void (async () => {
    const searchReady =
      env.SEARCH_ENABLED &&
      (await ensureSearchIndex()
        .then(() => true)
        .catch((error) => {
          logger.warn({ event: 'search.startup_degraded', err: error });
          return false;
        }));
    if (workers)
      await ensureQuotaState().catch((e) =>
        logger.error({ event: 'quota.rebuild_failed', err: e }),
      );
    const recovery = await reconcileOnce().catch((error) => {
      logger.error({ event: 'recovery.failed', err: error });
      return null;
    });
    logger.info({ event: 'api.started', searchReady, recovery });
    if (!workers) return;
    try {
      await verifyDeliveryTransport();
      const { tasksRecovered } = await workers.start();
      logger.info({
        event: 'api.worker_started',
        concurrency: env.WORKER_CONCURRENCY,
        tasksRecovered,
      });
    } catch (error) {
      logger.fatal({ event: 'api.worker_startup_failed', err: error });
    }
  })();
});
// Longer than a typical load balancer idle timeout, so the LB closes first.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const stopReconcileLoop = startReconcileLoop();

installShutdown([
  {
    name: 'http',
    close: async () => {
      stopReconcileLoop();
      await closeEventStreams();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  },
  ...(workers?.shutdownSteps ?? []),
  { name: 'smtp', close: async () => closeTransports() },
  {
    name: 'queues',
    close: () =>
      Promise.all([
        emailQueue.close(),
        searchSyncQueue.close(),
        webhookQueue.close(),
        taskQueue.close(),
      ]),
  },
  { name: 'postgres', close: () => prisma.$disconnect() },
  { name: 'redis', close: () => redis.quit() },
  { name: 'elasticsearch', close: () => elastic.close() },
]);
