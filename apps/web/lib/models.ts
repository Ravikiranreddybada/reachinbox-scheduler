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
export type BranchRule = 'OPENED' | 'CLICKED' | 'REPLIED';
export interface Step {
  id?: string;
  waitDays: number;
  condition?: StepCondition;
  /** "A" is the main path, "B" the branch. */
  branch?: 'A' | 'B';
  /** On a main-path step: leads who meet this before the next email move to branch B. */
  branchOn?: BranchRule | null;
  /** Copies for this step only, on top of the campaign's CC and BCC. */
  cc?: string[];
  bcc?: string[];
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
  /** More sending windows on top of the main one. */
  windows: Array<{ days: number[]; from: string; to: string }>;
  leadTimezone: boolean;
  /** Country codes, such as US or GB. */
  holidays: string[];
}
export interface Options {
  stopOnReply: boolean;
  stopOnDomainReply: boolean;
  bounceProtection: boolean;
  bounceThreshold: number;
  dailyLimit: number;
  maxNewLeadsPerDay: number | null;
  companyDailyCap: number | null;
  prioritizeNewLeads: boolean;
  autoOptimize: 'off' | 'reply' | 'open' | 'click';
  unsubscribeLink: boolean;
  unsubscribeScope: 'all' | 'campaign';
  openTracking: boolean;
  linkTracking: boolean;
  textOnly: 'off' | 'all' | 'first';
  matchProvider: boolean;
  /** Sending domains take turns before mailboxes do. */
  spreadDomains: boolean;
  /** Mail hosts whose leads the campaign leaves out. */
  skipProviders: MailHost[];
  skipUndeliverable: boolean;
  aiReplyDrafts: boolean;
  prospectValue: number;
  cc: string[];
  bcc: string[];
  /** A signature added under every step. Null adds none. */
  signatureId: string | null;
  /** A follow-up in the same thread quotes the email before it. */
  quotePrevious: boolean;
}
export type MailHost = 'google' | 'microsoft' | 'other' | 'gateway';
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
  /** A short summary of the lead's website, when research ran. */
  research?: {
    status: 'PENDING' | 'OK' | 'FAILED';
    url: string;
    summary: string;
    method: 'ai' | 'page';
    error: string;
  } | null;
}
export interface BusinessFact {
  title: string;
  text: string;
}
/** What GET /ai/overview returns. */
export interface AiOverview {
  enabled: boolean;
  facts: number;
  leads: number;
  senders: number;
  valuesToReview: number;
  repliesToReview: number;
  sortReplies: boolean;
  replyDrafts: boolean;
}
export type AgentName =
  'research' | 'plan' | 'leads' | 'write' | 'review' | 'personalise' | 'build';
export interface AgentRun {
  id: string;
  status: 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
  /** The agent that works now. */
  node: AgentName;
  log: Array<{ agent: AgentName; text: string; at: string }>;
  error: string;
  campaignId: string | null;
  goal: string;
  newFacts: BusinessFact[];
  leftOut: Array<{ email: string; reason: string }>;
  problems: string[];
  createdAt: string;
}
export interface AgentRuns {
  items: AgentRun[];
}
export interface AiColumn {
  id: string;
  name: string;
  prompt: string;
  useResearch: boolean;
  createdAt: string;
  counts: Partial<Record<'PENDING' | 'DRAFT' | 'APPROVED' | 'REJECTED' | 'FAILED', number>>;
}
export interface CampaignLead {
  /** Why the lead stopped or was skipped, in plain words. */
  stopReason: string | null;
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
  /** Where answers go. Null means the mailbox's own address. */
  replyTo: string | null;
  rampStartedAt: string | null;
  rampStart: number | null;
  rampStep: number | null;
  /** Lower than dailyLimit during a slow start. */
  todayLimit: number | null;
  sentToday: number;
  bouncedToday: number;
  sent30: number;
  /** 0 to 100 from the measured parts. Null with too few emails to judge. */
  health: number | null;
  healthSample: number;
  healthParts: ScorePart[];
  tags: string[];
  /** Set when SupMail paused the mailbox itself. */
  quarantinedAt: string | null;
  quarantineReason: string | null;
}
export interface ScorePart {
  key: string;
  label: string;
  value: string;
  lost: number;
  note: string;
}
export interface HealthScore {
  score: number | null;
  sample: number;
  parts: ScorePart[];
}
export interface SenderIncident {
  id: string;
  kind:
    'quarantined' | 'paused' | 'resumed' | 'connection_error' | 'connection_ok' | 'bounce_spike';
  detail: string;
  createdAt: string;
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
export interface ReplySource {
  id: string;
  title: string;
  quote: string;
}
export type ReplyDraftStatus = 'PENDING' | 'HANDOFF' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';
export interface ReplyDraft {
  id: string;
  threadId: string;
  body: string;
  sources: ReplySource[];
  handoffReason: string;
  status: ReplyDraftStatus;
  createdAt: string;
}
export interface QueuedDraft extends ReplyDraft {
  thread: Pick<Thread, 'id' | 'subject' | 'contactEmail' | 'contactName' | 'preview' | 'tag'>;
}
export type DealStatus = 'OPEN' | 'WON' | 'LOST';
export interface Deal {
  id: string;
  name: string;
  stage: string;
  value: number;
  ownerId: string | null;
  notes: string;
  status: DealStatus;
  closedAt: string | null;
  leadId: string | null;
  threadId: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface DealRow extends Deal {
  lead: Pick<Lead, 'id' | 'email' | 'firstName' | 'lastName' | 'company'> | null;
  thread: { id: string; subject: string; tag: string | null } | null;
}
export interface DealBoard {
  stages: string[];
  items: DealRow[];
  totals: Array<{ status: DealStatus; stage: string; count: number; value: number }>;
}
export interface KnowledgeEntry {
  id: string;
  kind: 'PAGE' | 'FAQ';
  title: string;
  body: string;
  updatedAt?: string;
}
export interface ThreadDetail extends Thread {
  sender: { id: string; email: string; displayName: string | null };
  timeline: TimelineItem[];
  campaignLead: {
    stepsSent: number;
    status: string;
    opportunity: boolean;
    lead: Lead;
    campaign: { id: string; name: string };
  } | null;
  /** The lead this conversation is about, from its campaign, its address, or a link by hand. */
  lead: Lead | null;
  deal: Deal | null;
  /** The newest AI answer that waits for a person, if any. */
  replyDrafts: ReplyDraft[];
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
  tagColors: Record<string, TagColor>;
  positiveTags: string[];
  meetingTags: string[];
  pipelineStages: string[];
  tagStages: Record<string, string>;
  calendarUrl: string;
}
export const TAG_COLORS = [
  'grey',
  'blue',
  'green',
  'amber',
  'red',
  'purple',
  'pink',
  'teal',
] as const;
export type TagColor = (typeof TAG_COLORS)[number];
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
  /** People who have no account yet. Empty unless you manage the members. */
  invites: WorkspaceInvite[];
}
export interface WorkspaceInvite {
  id: string;
  email: string;
  role: MemberRole;
  expiresAt: string;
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
  /** Templates saved before S5 have no windows, lead zone or holidays. */
  schedule: Omit<Schedule, 'startsAt' | 'endsAt' | 'windows' | 'leadTimezone' | 'holidays'> &
    Partial<Pick<Schedule, 'windows' | 'leadTimezone' | 'holidays'>>;
}
export type KeyScope = 'READ' | 'WRITE' | 'SEND';
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scope: KeyScope;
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
  /** Mailboxes of this workspace on the domain. */
  mailboxes: number;
  score: HealthScore;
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
  | 'invalid'
  | 'suppressed'
  | 'blocked_domain'
  | 'undeliverable'
  | 'provider'
  | 'duplicate'
  | 'missing_variable';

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
  /** Where the eligible leads get mail. Null when no option needed DNS facts. */
  hosts: {
    google: number;
    microsoft: number;
    other: number;
    unknown: number;
    gateways: Array<{ name: string; leads: number }>;
  } | null;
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

export type CommandStatus = 'DRAFT' | 'RUNNING' | 'DONE' | 'FAILED' | 'CANCELLED';
export interface CommandStep {
  action: string;
  title: string;
  input: Record<string, unknown>;
  sends: boolean;
}
export interface CommandPlan {
  id: string;
  request: string;
  planner: 'rules' | 'ai';
  steps: CommandStep[];
  results: Array<{ status: number; ok: boolean; body: string }>;
  status: CommandStatus;
  note: string;
  createdAt: string;
  finishedAt: string | null;
  mine: boolean;
}
