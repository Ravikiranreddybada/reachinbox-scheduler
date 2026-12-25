import { env } from '../config/env.js';
import { createWebhookWorker } from '../services/activity.js';
import { startInboxLoop } from '../services/imapSync.js';
import { createDeliveryWorker, createSearchSyncWorker } from './emailWorker.js';
import { createTaskWorker, recoverTasks } from './taskWorker.js';

/**
 * Every background worker, in one place. `worker.ts` and the single-service mode
 * of `server.ts` both use it, so neither can leave one out.
 */
export function createWorkers() {
  const delivery = createDeliveryWorker();
  const webhooks = createWebhookWorker();
  const tasks = createTaskWorker();
  const searchSync = env.SEARCH_ENABLED ? createSearchSyncWorker() : null;
  const stopInboxLoop = startInboxLoop();

  return {
    async start() {
      void delivery.run();
      void webhooks.run();
      const tasksRecovered = await recoverTasks();
      void tasks.run();
      if (searchSync) void searchSync.run();
      return { tasksRecovered };
    },
    // Worker.close() waits for in-flight jobs, so no send is cut off mid-way.
    shutdownSteps: [
      { name: 'inbox-loop', close: async () => stopInboxLoop() },
      { name: 'webhook-worker', close: () => webhooks.close() },
      { name: 'task-worker', close: () => tasks.close() },
      { name: 'delivery-worker', close: () => delivery.close() },
      { name: 'search-worker', close: async () => void (await searchSync?.close()) },
    ],
  };
}
