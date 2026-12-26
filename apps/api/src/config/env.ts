import dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const envPath = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
].find(existsSync);
if (envPath) dotenv.config({ path: envPath, quiet: true });

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value?.trim() ? value.trim() : undefined));

const optionalUrl = optionalString.pipe(z.string().url().optional());

const boolFlag = (fallback: boolean) =>
  z
    .enum(['true', 'false'])
    .default(fallback ? 'true' : 'false')
    .transform((value) => value === 'true');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
    /** More addresses of the same dashboard, comma list. Links in emails always use WEB_ORIGIN. */
    WEB_ORIGIN_EXTRA: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z
            .string()
            .url()
            .transform((value) => new URL(value).origin),
        ),
      ),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    ELASTICSEARCH_URL: z.string().url().default('http://localhost:9200'),
    ELASTICSEARCH_USERNAME: optionalString,
    ELASTICSEARCH_PASSWORD: optionalString,
    SESSION_SECRET: z.string().min(32),
    /** Base64 32-byte key for secrets at rest (openssl rand -base64 32). Required: no fallback. */
    DATA_ENCRYPTION_KEY: z
      .string()
      .refine((value) => Buffer.from(value.trim(), 'base64').length === 32, {
        message: 'DATA_ENCRYPTION_KEY must be 32 bytes, base64 encoded (openssl rand -base64 32).',
      })
      .transform((value) => value.trim()),
    /** Comma-separated retired keys. They still decrypt; `pnpm rotate-secrets` re-encrypts. */
    DATA_ENCRYPTION_KEY_PREVIOUS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((key) => key.trim())
          .filter(Boolean),
      ),
    /** Public base URL of the API, used in unsubscribe links. */
    API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
    BULL_BOARD_ADMIN_EMAILS: z.string().default(''),
    /** Bearer token for /metrics. When unset, /metrics is open (local development only). */
    METRICS_TOKEN: optionalString,
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    GOOGLE_CALLBACK_URL: z.string().url().default('http://localhost:4000/auth/google/callback'),
    /** `smtp` sends through Ethereal; `stream` renders messages in-process for load tests. */
    DELIVERY_TRANSPORT: z.enum(['smtp', 'stream']).default('smtp'),
    ETHEREAL_HOST: z.string().default('smtp.ethereal.email'),
    ETHEREAL_PORT: z.coerce.number().int().default(587),
    ETHEREAL_USER: optionalString,
    ETHEREAL_PASSWORD: optionalString,
    ETHEREAL_FROM_NAME: z.string().default('SupMail Demo'),
    /** Per-worker memory budget for attachment bytes kept between sends (LRU). */
    ATTACHMENT_CACHE_BYTES: z.coerce
      .number()
      .int()
      .min(0)
      .default(64 * 1024 * 1024),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(8),
    /** Minimum spacing between two sends from the same sender, across all workers. */
    MIN_SEND_INTERVAL_MS: z.coerce.number().int().min(0).max(3_600_000).default(2000),
    MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().min(1).default(200),
    MAX_EMAILS_PER_HOUR_PER_TENANT: z.coerce.number().int().min(1).default(5000),
    MAX_EMAILS_PER_HOUR_GLOBAL: z.coerce.number().int().min(1).default(20000),
    /** A PROCESSING row older than this is presumed abandoned and is reclaimed. */
    PROCESSING_LEASE_MS: z.coerce.number().int().min(60_000).default(300_000),
    RECONCILE_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(10_000)
      .default(5 * 60_000),
    /**
     * Only emails due within this window own a BullMQ delayed job. Later ones wait
     * in PostgreSQL and are queued by the reconciler as they come into range, so
     * Redis memory is bounded by the horizon, not by how far ahead people schedule.
     */
    ENQUEUE_HORIZON_MS: z.coerce
      .number()
      .int()
      .min(60_000)
      .default(6 * 3_600_000),
    /** Run the delivery worker inside the API process (single-service hosting). */
    RUN_WORKER: boolFlag(false),
    /** When false, nothing is indexed or searched and no Elasticsearch is needed. */
    SEARCH_ENABLED: boolFlag(true),
    /** How often connected mailboxes are checked for replies. */
    IMAP_POLL_INTERVAL_MS: z.coerce.number().int().min(15_000).default(60_000),
    /** Lets webhooks and mail servers use localhost or a private network. Off by default. */
    ALLOW_PRIVATE_HOSTS: boolFlag(false),
    /** Optional. AI writing and reply drafts are off without it. */
    GEMINI_API_KEY: optionalString,
    GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
    /** Optional. Outlook mailboxes need this app registration to connect. */
    MICROSOFT_CLIENT_ID: optionalString,
    MICROSOFT_CLIENT_SECRET: optionalString,
    /** Unset: made from API_PUBLIC_URL. */
    MICROSOFT_REDIRECT_URI: optionalUrl,
    /**
     * Gmail and Workspace mailboxes by Google sign-in. Uses the same OAuth client as
     * "Log In with Google" (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET), with its own callback.
     * Unset: made from API_PUBLIC_URL. Google must list the same address.
     */
    GOOGLE_MAILBOX_REDIRECT_URI: optionalUrl,
    /** A mailbox pauses itself after this many failed send attempts in a row. */
    QUARANTINE_FAILURES: z.coerce.number().int().min(2).max(100).default(5),
    /** ...or when, within 24 hours, at least this many of its emails bounced... */
    QUARANTINE_BOUNCES: z.coerce.number().int().min(2).max(1_000).default(5),
    /** ...and they are more than this percent of what it sent in those 24 hours. */
    QUARANTINE_BOUNCE_PERCENT: z.coerce.number().min(1).max(100).default(10),
    /** An out-of-office return date further away than this is not trusted. */
    OUT_OF_OFFICE_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(60),
    /** Website research and AI columns: jobs that run at once in the worker. */
    ENRICH_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),
    /** The most bytes read from one web page or shared sheet. */
    FETCH_MAX_BYTES: z.coerce.number().int().min(10_000).max(20_000_000).default(2_000_000),
    /** The most leads one AI column or research run takes at a time. */
    AI_COLUMN_MAX_LEADS: z.coerce.number().int().min(1).max(10_000).default(500),
    /** The most leads the campaign agents read and choose from in one run. */
    AI_AGENT_MAX_LEADS: z.coerce.number().int().min(1).max(1_000).default(200),
    /** How many times the reviewer agent may send the emails back to the writer. */
    AI_AGENT_MAX_REVISIONS: z.coerce.number().int().min(0).max(5).default(2),
    /** The shortest time between two automatic refreshes of a Google Sheet. */
    SHEET_REFRESH_MIN_HOURS: z.coerce.number().int().min(1).max(720).default(6),
    /** The most rows in one lead export. */
    LEAD_EXPORT_MAX_ROWS: z.coerce.number().int().min(100).max(1_000_000).default(50_000),
    /** How long a workspace invite can be accepted, and how many one person sends per hour. */
    INVITE_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    INVITE_HOURLY_LIMIT: z.coerce.number().int().min(1).max(1000).default(20),
    /** From address of account mail, such as a password reset. Default: the login that sends it. */
    SYSTEM_MAIL_FROM: optionalString,
    /** Real SMTP server for account mail only. Unset: the shared one, if it really delivers. */
    SYSTEM_SMTP_HOST: optionalString,
    SYSTEM_SMTP_PORT: z.coerce.number().int().default(587),
    SYSTEM_SMTP_USER: optionalString,
    SYSTEM_SMTP_PASSWORD: optionalString,
    /** Web push (I32). Make a pair with `npx web-push generate-vapid-keys`. Unset: push is off. */
    VAPID_PUBLIC_KEY: optionalString,
    VAPID_PRIVATE_KEY: optionalString,
    /** Who the push services can contact: mailto:you@example.com or an https:// page. */
    VAPID_SUBJECT: optionalString,
    /** A known website visitor alerts Slack at most once in this many hours, per lead and site. */
    VISITOR_ALERT_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    SLACK_CLIENT_ID: optionalString,
    SLACK_CLIENT_SECRET: optionalString,
    SLACK_REDIRECT_URI: optionalString,
  })
  .superRefine((value, ctx) => {
    if (value.ENQUEUE_HORIZON_MS < value.RECONCILE_INTERVAL_MS * 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['ENQUEUE_HORIZON_MS'],
        message: 'ENQUEUE_HORIZON_MS must be at least twice RECONCILE_INTERVAL_MS.',
      });
    }
    if (value.NODE_ENV === 'production' && /replace|changeme|example/i.test(value.SESSION_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['SESSION_SECRET'],
        message: 'SESSION_SECRET still holds the placeholder value.',
      });
    }
  });

const parsed = schema.parse(process.env);
const apiBase = parsed.API_PUBLIC_URL.replace(/\/+$/, '');
/** Sign-in callbacks follow the public API address, so a deployed server never sends localhost. */
export const env = {
  ...parsed,
  MICROSOFT_REDIRECT_URI: parsed.MICROSOFT_REDIRECT_URI ?? `${apiBase}/auth/microsoft/callback`,
  GOOGLE_MAILBOX_REDIRECT_URI:
    parsed.GOOGLE_MAILBOX_REDIRECT_URI ?? `${apiBase}/auth/google-mailbox/callback`,
};
export type Env = typeof env;
