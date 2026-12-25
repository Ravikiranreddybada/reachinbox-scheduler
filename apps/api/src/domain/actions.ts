import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * The actions an agent may take, each one an API call. The MCP server (E03)
 * and the command centre (#01) both use this list, and both make the call
 * through the real API, so roles, key scopes, audit and rate limits apply the
 * same way as for any other client.
 */
export interface Action {
  name: string;
  /** One short sentence for a person reading a plan. */
  title: string;
  description: string;
  method: 'GET' | 'POST' | 'PATCH';
  /** `{name}` parts are filled from the input and left out of the body or query. */
  path: string;
  input: z.ZodObject;
  /** Sends email or can start sending (needs a key with send rights). */
  sends?: boolean;
  /** Fills in values the API needs, such as a stable idempotency key. */
  prepare?: (input: Record<string, unknown>) => Record<string, unknown>;
}

const id = z.string().cuid();
const iso = z.string().datetime({ offset: true });

export const ACTIONS: Action[] = [
  {
    name: 'list_campaigns',
    title: 'List campaigns',
    description: 'Campaigns with their status and counts. Filter by status or a name.',
    method: 'GET',
    path: '/api/campaigns',
    input: z.object({
      status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED']).optional(),
      q: z.string().max(120).optional().describe('Words in the campaign name'),
      limit: z.number().int().min(1).max(50).optional(),
    }),
  },
  {
    name: 'get_campaign',
    title: 'Read a campaign',
    description: 'One campaign with its steps, mailboxes, schedule and options.',
    method: 'GET',
    path: '/api/campaigns/{campaignId}',
    input: z.object({ campaignId: id }),
  },
  {
    name: 'campaign_preflight',
    title: 'Check a campaign before launch',
    description:
      'Who would get mail, who is skipped and why, and when the campaign ends. Sends nothing.',
    method: 'POST',
    path: '/api/campaigns/{campaignId}/preflight',
    input: z.object({ campaignId: id }),
  },
  {
    name: 'create_campaign',
    title: 'Create a draft campaign',
    description:
      'A new draft sequence campaign with the workspace defaults. It sends nothing until launched.',
    method: 'POST',
    path: '/api/campaigns',
    input: z.object({ name: z.string().min(1).max(120) }),
  },
  {
    name: 'pause_campaign',
    title: 'Pause a campaign',
    description: 'Stops a running campaign. Queued emails wait until it resumes.',
    method: 'POST',
    path: '/api/campaigns/{campaignId}/pause',
    input: z.object({ campaignId: id }),
  },
  {
    name: 'resume_campaign',
    title: 'Resume a campaign',
    description: 'Starts a paused campaign again. Emails go out.',
    method: 'POST',
    path: '/api/campaigns/{campaignId}/resume',
    input: z.object({ campaignId: id }),
    sends: true,
  },
  {
    name: 'launch_campaign',
    title: 'Launch a campaign',
    description: 'Starts a draft campaign. Emails go out on its schedule.',
    method: 'POST',
    path: '/api/campaigns/{campaignId}/launch',
    input: z.object({ campaignId: id }),
    sends: true,
  },
  {
    name: 'add_leads_to_campaign',
    title: 'Add leads to a campaign',
    description: 'Adds leads by ID or a whole list. A running campaign starts emailing them.',
    method: 'POST',
    path: '/api/campaigns/{campaignId}/leads',
    input: z.object({
      campaignId: id,
      leadIds: z.array(id).min(1).max(5_000).optional(),
      listId: id.optional(),
    }),
    sends: true,
  },
  {
    name: 'list_leads',
    title: 'Find leads',
    description: 'Leads that match words or fields, 50 at a time.',
    method: 'GET',
    path: '/api/leads',
    input: z.object({
      q: z.string().max(200).optional(),
      listId: id.optional(),
      company: z.string().max(200).optional(),
      title: z.string().max(200).optional(),
      engagement: z.enum(['opened', 'clicked', 'replied', 'bounced']).optional(),
      page: z.number().int().min(1).optional(),
    }),
  },
  {
    name: 'create_lead',
    title: 'Add a lead',
    description: 'Adds one lead, or updates the lead with the same email.',
    method: 'POST',
    path: '/api/leads',
    input: z.object({
      email: z.string().email(),
      firstName: z.string().max(200).optional(),
      lastName: z.string().max(200).optional(),
      company: z.string().max(200).optional(),
      title: z.string().max(200).optional(),
      listId: id.optional(),
    }),
  },
  {
    name: 'list_lead_lists',
    title: 'List lead lists',
    description: 'The lead lists of the workspace with their sizes.',
    method: 'GET',
    path: '/api/lead-lists',
    input: z.object({}),
  },
  {
    name: 'list_threads',
    title: 'List conversations',
    description: 'Onebox conversations in a folder, newest first.',
    method: 'GET',
    path: '/api/threads',
    input: z.object({
      folder: z
        .string()
        .max(40)
        .optional()
        .describe('inbox, unread, approvals, sent, done, archived'),
      tag: z.string().max(40).optional(),
      q: z.string().max(200).optional(),
    }),
  },
  {
    name: 'get_thread',
    title: 'Read a conversation',
    description: 'One conversation with its messages, lead, deal and waiting AI answer.',
    method: 'GET',
    path: '/api/threads/{threadId}',
    input: z.object({ threadId: id }),
  },
  {
    name: 'tag_thread',
    title: 'Tag a conversation',
    description:
      'Sets the tag, for example Interested. A tag with a pipeline stage opens or moves a deal.',
    method: 'PATCH',
    path: '/api/threads/{threadId}',
    input: z.object({ threadId: id, tag: z.string().min(1).max(40).nullable() }),
  },
  {
    name: 'reply_to_thread',
    title: 'Send a reply',
    description: 'Sends a reply in the conversation, now or at sendAt. The same text is sent once.',
    method: 'POST',
    path: '/api/threads/{threadId}/reply',
    input: z.object({
      threadId: id,
      body: z.string().min(1).max(100_000).describe('HTML or plain text'),
      sendAt: iso.optional(),
      idempotencyKey: z.string().min(8).max(100).optional(),
    }),
    sends: true,
    prepare: (input) => ({
      ...input,
      idempotencyKey:
        input.idempotencyKey ??
        `agent:${createHash('sha256').update(`${input.threadId}\n${input.body}`).digest('hex').slice(0, 40)}`,
    }),
  },
  {
    name: 'list_reply_drafts',
    title: 'List AI answers waiting for approval',
    description: 'AI answers to approve and conversations the AI passed to a person.',
    method: 'GET',
    path: '/api/reply-drafts',
    input: z.object({}),
  },
  {
    name: 'approve_reply_draft',
    title: 'Approve and send an AI answer',
    description: 'Sends the AI answer once, as written or with an edited body.',
    method: 'POST',
    path: '/api/reply-drafts/{draftId}/approve',
    input: z.object({ draftId: id, body: z.string().min(1).max(100_000).optional() }),
    sends: true,
  },
  {
    name: 'reject_reply_draft',
    title: 'Reject an AI answer',
    description: 'Throws the AI answer away, or dismisses a handoff.',
    method: 'POST',
    path: '/api/reply-drafts/{draftId}/reject',
    input: z.object({ draftId: id }),
  },
  {
    name: 'get_analytics',
    title: 'Read analytics',
    description:
      'Totals, emails per day, accounts and the funnel for a date range (default: last 28 days).',
    method: 'GET',
    path: '/api/analytics',
    input: z.object({ from: iso.optional(), to: iso.optional(), campaignId: id.optional() }),
  },
  {
    name: 'list_deals',
    title: 'List deals',
    description: 'The pipeline: stages, deals and totals.',
    method: 'GET',
    path: '/api/deals',
    input: z.object({}),
  },
  {
    name: 'update_deal',
    title: 'Change a deal',
    description:
      'Moves a deal to a stage, changes its value or notes, or closes it as won or lost.',
    method: 'PATCH',
    path: '/api/deals/{dealId}',
    input: z.object({
      dealId: id,
      stage: z.string().min(1).max(40).optional(),
      value: z.number().int().min(0).optional(),
      notes: z.string().max(5_000).optional(),
      status: z.enum(['OPEN', 'WON', 'LOST']).optional(),
    }),
  },
  {
    name: 'search_knowledge',
    title: 'Search the knowledge base',
    description: 'Facts and FAQs that match the words.',
    method: 'GET',
    path: '/api/knowledge',
    input: z.object({ q: z.string().min(1).max(200) }),
  },
  {
    name: 'block_entries',
    title: 'Block domains or addresses',
    description: 'No email goes to these domains or addresses again.',
    method: 'POST',
    path: '/api/blocklist',
    input: z.object({ entries: z.array(z.string().max(254)).min(1).max(500) }),
  },
];

export const actionNamed = (name: string) => ACTIONS.find((action) => action.name === name);

export interface ApiCall {
  method: Action['method'];
  path: string;
  body?: Record<string, unknown>;
}

/** Checks the input and turns it into the API request. Throws a ZodError on bad input. */
export function toApiCall(action: Action, raw: unknown): ApiCall {
  const input = action.input.strict().parse(raw ?? {}) as Record<string, unknown>;
  const values = action.prepare ? action.prepare(input) : input;
  const rest: Record<string, unknown> = { ...values };
  const path = action.path.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = rest[key];
    delete rest[key];
    return encodeURIComponent(String(value));
  });
  if (action.method !== 'GET') return { method: action.method, path, body: rest };
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined && value !== null) query.set(key, String(value));
  }
  const text = query.toString();
  return { method: 'GET', path: text ? `${path}?${text}` : path };
}
