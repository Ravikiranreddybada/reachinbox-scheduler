import type { AttachmentInfo } from './types';

export type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
export interface CampaignStats {
  leads: number;
  contacted: number;
  sent: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  opportunities: number;
}
export type Progress = Record<'SCHEDULED' | 'PROCESSING' | 'SENT' | 'FAILED' | 'CANCELLED', number>;
export interface Campaign {
  id: string;
  name: string;
  kind: 'QUICK' | 'SEQUENCE';
  status: CampaignStatus;
  pausedReason: string | null;
  tags: string[];
  recipientCount: number;
  launchedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  progress: Progress;
  stats: CampaignStats;
}
export interface Variant {
  id?: string;
  subject: string;
  body: string;
  enabled: boolean;
  attachments?: AttachmentInfo[];
}
export type StepCondition = 'ALWAYS' | 'OPENED' | 'NOT_OPENED' | 'CLICKED' | 'NOT_CLICKED';
export interface Step {
  id?: string;
  waitDays: number;
  condition?: StepCondition;
  variants: Variant[];
}
export interface Schedule {
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string;
  days: number[];
  from: string;
  to: string;
  gapMinutes: number;
}
export interface Options {
  stopOnReply: boolean;
  stopOnDomainReply: boolean;
  bounceProtection: boolean;
  bounceThreshold: number;
  dailyLimit: number;
  maxNewLeadsPerDay: number | null;
  prioritizeNewLeads: boolean;
  autoOptimize: 'off' | 'reply' | 'open' | 'click';
  unsubscribeLink: boolean;
  unsubscribeScope: 'all' | 'campaign';
  openTracking: boolean;
  linkTracking: boolean;
  textOnly: 'off' | 'all' | 'first';
  matchProvider: boolean;
  skipUndeliverable: boolean;
  aiReplyDrafts: boolean;
  prospectValue: number;
  cc: string[];
  bcc: string[];
}
export interface VariantStats {
  variantId: string;
  sent: number;
  opened: number;
  clicked: number;
  replied: number;
}
export interface CampaignDetail extends Campaign {
  schedule: Schedule;
  options: Options;
  senderIds: string[];
  leadCount: number;
  steps: Array<Step & { id: string; position: number }>;
  variantStats: VariantStats[];
}
export interface Lead {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  title: string;
  location: string;
  phone: string;
  website: string;
  linkedin: string;
  createdAt: string;
  custom: Record<string, string>;
  emailCheck: 'OK' | 'RISKY' | 'INVALID' | null;
  emailCheckNote: string;
  lists: Array<{ id: string; name: string }>;
  campaigns: number;
}
export interface CampaignLead {
  id: string;
  status: string;
  stepsSent: number;
  opportunity: boolean;
  lastContactedAt: string | null;
  repliedAt: string | null;
  lead: Lead;
}
export interface LeadList {
  id: string;
  name: string;
  leads: number;
  createdAt: string;
  updatedAt: string;
}
export interface Sender {
  id: string;
  email: string;
  displayName: string | null;
  active: boolean;
  dailyLimit: number | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpConfigured: boolean;
  imapHost: string | null;
  imapPort: number | null;
  imapUser: string | null;
  imapSyncedAt: string | null;
  imapError: string | null;
  oauthProvider: string | null;
  trackingDomain: string | null;
  rampStartedAt: string | null;
  rampStart: number | null;
  rampStep: number | null;
  /** Lower than dailyLimit during a slow start. */
  todayLimit: number | null;
  sentToday: number;
  bouncedToday: number;
  sent30: number;
  health: number | null;
}
export interface Thread {
  id: string;
  contactEmail: string;
  contactName: string;
  subject: string;
  preview: string;
  senderId: string;
  sender: { email: string };
  tag: string | null;
  primary: boolean;
  unread: boolean;
  done: boolean;
  archived: boolean;
  automatic: boolean;
  remindAt: string | null;
  draft: string | null;
  lastDirection: 'INBOUND' | 'OUTBOUND';
  lastMessageAt: string;
}
export interface TimelineItem {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  from: string;
  fromName: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  at: string;
  status: string;
}
export interface ThreadDetail extends Thread {
  timeline: TimelineItem[];
  campaignLead: {
    stepsSent: number;
    status: string;
    opportunity: boolean;
    lead: Lead;
    campaign: { id: string; name: string };
  } | null;
}
export interface AccountSettings {
  theme: 'dark' | 'light' | 'system';
  timezone: string;
  opportunityValue: number;
  autoTag: boolean;
  aiTag: boolean;
  excludeAutomatic: boolean;
  cc: string[];
  bcc: string[];
  scheduledView: boolean;
  remindersView: boolean;
  tags: string[];
}
export interface Account {
  name: string;
  email: string;
  avatarUrl: string | null;
  settings: AccountSettings;
}
export type MemberRole = 'ADMIN' | 'MEMBER' | 'VIEWER';
export type WorkspaceRole = 'OWNER' | MemberRole;
export interface Workspace {
  id: string;
  name: string;
  personal: boolean;
  owned: boolean;
  /** Your role here. */
  role: WorkspaceRole;
  createdAt: string;
  members: Array<{ id: string; name: string; email: string; role: MemberRole }>;
}
export interface AuditEntry {
  id: string;
  action: string;
  targetId: string | null;
  details: Record<string, unknown>;
  viaApiKey: boolean;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
}
export interface Template {
  id: string;
  name: string;
  category: string;
  subject: string;
  body: string;
  createdAt: string;
}
export interface ScheduleTemplate {
  id: string;
  name: string;
  schedule: Omit<Schedule, 'startsAt' | 'endsAt'>;
}
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}
export interface DnsResult {
  state: 'pass' | 'warn' | 'fail';
  record: string | null;
  message: string;
}
export interface DomainHealth {
  domain: string;
  provider: string;
  spf: DnsResult;
  dkim: DnsResult;
  dmarc: DnsResult;
}
export interface Signature {
  id: string;
  name: string;
  body: string;
  isDefault: boolean;
}
export interface List<T> {
  items: T[];
}
export interface Paged<T> extends List<T> {
  total: number;
  page: number;
  limit: number;
}

export type SkipReason =
  'invalid' | 'suppressed' | 'blocked_domain' | 'undeliverable' | 'duplicate' | 'missing_variable';

/** What launch would do. The API runs the same checks when you launch. */
export interface Preflight {
  problems: string[];
  warnings: string[];
  waiting: number;
  eligible: number;
  skippedTotal: number;
  skippedByReason: Partial<Record<SkipReason, number>>;
  skipped: Array<{ campaignLeadId: string; email: string; reason: SkipReason; message: string }>;
  mailboxes: Array<{ id: string; email: string; problems: string[] }>;
  firstSendAt: string | null;
  lastFirstSendAt: string | null;
  estimatedFinishAt: string | null;
}

export interface QueueMailbox {
  id: string;
  email: string;
  displayName: string | null;
  active: boolean;
  scheduled: number;
  waiting: number;
  sending: number;
  failed: number;
  oldestWaiting: {
    id: string;
    recipient: string;
    subject: string;
    scheduledAt: string;
    reason: string | null;
  } | null;
}

export interface QueueReport {
  at: string;
  failedSinceDays: number;
  totals: { scheduled: number; waiting: number; sending: number; failed: number };
  mailboxes: QueueMailbox[];
}
