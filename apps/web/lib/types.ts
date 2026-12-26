export type User = {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  slackConnection?: { teamName?: string | null; channelName?: string | null } | null;
};
export type EmailStatus = 'SCHEDULED' | 'PROCESSING' | 'SENT' | 'FAILED' | 'CANCELLED';
export type Email = {
  id: string;
  recipient: string;
  subject: string;
  /** Short plain-text preview. Search results mark matches with \u0002 and \u0003. */
  preview: string;
  scheduledAt: string;
  sentAt?: string | null;
  status: EmailStatus;
  errorMessage?: string | null;
  attempts?: number;
  starred: boolean;
  /** True when the email only went to the test server. */
  testDelivery?: boolean;
};
export type AttachmentInfo = { id: string; filename: string; contentType: string; size: number };
export type Explanation = { summary: string; nextStep: string };
export type EmailEvent = {
  id: string;
  /** status, held, waiting, quota, pacing, server_reply */
  kind: string;
  status: Email['status'] | null;
  fromStatus: Email['status'] | null;
  message: string | null;
  details: {
    scheduledAt?: string;
    attempts?: number;
    until?: string;
    code?: number;
    willRetry?: boolean;
  };
  count: number;
  at: string;
  lastAt: string;
  explanation: Explanation | null;
};
export type EmailDetail = Omit<Email, 'preview'> & {
  body: string;
  campaignId: string;
  /** Set when the email is one step of a campaign. */
  campaignLeadId: string | null;
  sender: { email: string; displayName?: string | null };
  /** True when this email went, or would go, only to the test server. */
  reachesNobody: boolean;
  previewUrl?: string | null;
  attachments: AttachmentInfo[];
  /** Plain words for a failure, when the email failed. */
  explanation: Explanation | null;
  events: EmailEvent[];
};
export type Mailbox = 'scheduled' | 'sent';
export type Stats = {
  scheduled: number;
  processing: number;
  sent: number;
  failed: number;
  cancelled: number;
};
export type SchedulePayload = {
  sender: string;
  senderName: string;
  recipients: string[];
  subject: string;
  body: string;
  scheduledAt: string;
  delayBetweenMs: number;
  hourlyLimit?: number;
  attachmentIds: string[];
  idempotencyKey: string;
};
