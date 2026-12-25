import { env } from './config/env.js';
import { elastic, prisma, redis } from './lib/infra.js';
import { installShutdown } from './lib/lifecycle.js';
import { logger } from './lib/logger.js';
import { emailQueue, searchSyncQueue } from './queues/emailQueue.js';
import { taskQueue } from './queues/taskQueue.js';
import { ensureQuotaState } from './services/quotaRecovery.js';
import { reconcileOnce, startReconcileLoop } from './services/recovery.js';
import { ensureSearchIndex } from './services/search.js';
import { webhookQueue } from './services/activity.js';
import { closeTransports } from './services/transports.js';
import { verifyDeliveryTransport } from './workers/emailWorker.js';
import { createWorkers } from './workers/startWorkers.js';

const workers = createWorkers();
const stopReconcileLoop = startReconcileLoop();

const shutdown = installShutdown([
  { name: 'reconcile-loop', close: async () => stopReconcileLoop() },
  ...workers.shutdownSteps,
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
  { name: 'smtp', close: async () => closeTransports() },
  { name: 'postgres', close: () => prisma.$disconnect() },
  { name: 'redis', close: () => redis.quit() },
  { name: 'elasticsearch', close: () => elastic.close() },
]);

async function start() {
  // Fail fast on bad SMTP credentials instead of burning retries on every job.
  await verifyDeliveryTransport();
  const searchReady =
    env.SEARCH_ENABLED &&
    (await ensureSearchIndex()
      .then(() => true)
      .catch((error) => {
        logger.warn({ event: 'search.startup_degraded', err: error });
        return false;
      }));
  // Hourly quotas live in Redis; rebuild them from PostgreSQL if Redis restarted empty.
  await ensureQuotaState();
  const recovery = await reconcileOnce();
  const { tasksRecovered } = await workers.start();
  logger.info({
    event: 'worker.started',
    concurrency: env.WORKER_CONCURRENCY,
    transport: env.DELIVERY_TRANSPORT,
    minSendIntervalMs: env.MIN_SEND_INTERVAL_MS,
    searchReady,
    recovery,
    tasksRecovered,
  });
}

start().catch((error) => {
  logger.fatal({ event: 'worker.startup_failed', err: error });
  void shutdown('startup_failed', 1);
});
