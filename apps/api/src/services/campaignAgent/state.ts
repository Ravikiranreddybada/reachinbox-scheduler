import { z } from 'zod';
import type { DraftEmail } from '../../domain/draftCheck.js';
import { languageSchema } from '../ai.js';
import { type BusinessFact, siteUrl } from '../business.js';
import { MAX_AI_EMAILS } from '../sequenceWriter.js';

/** What a person asks the agents for. */
export const agentBrief = z.object({
  goal: z.string().trim().min(10, 'Say in a sentence what you want.').max(2_000),
  website: z.union([z.literal(''), siteUrl]).default(''),
  /** Null: choose from all leads. */
  listId: z.string().cuid().nullable().default(null),
  emails: z.number().int().min(1).max(MAX_AI_EMAILS).default(3),
  language: languageSchema,
  /** Write a first line per lead from its website. Each one waits for approval. */
  firstLines: z.boolean().default(true),
  /** Prepare an answer to each reply. Each one waits for approval. */
  replyDrafts: z.boolean().default(true),
  timezone: z.string().max(60).optional(),
});
export type AgentBrief = z.infer<typeof agentBrief>;

export interface AgentState {
  facts: BusinessFact[];
  /** Facts from the website that are not in the knowledge base yet. */
  newFacts: BusinessFact[];
  plan: { name: string; angle: string; audience: string } | null;
  leadIds: string[];
  leftOut: Array<{ email: string; reason: string }>;
  emails: DraftEmail[];
  /** What the reviewer still wants changed. */
  problems: string[];
  revisions: number;
}

export const emptyState: AgentState = {
  facts: [],
  newFacts: [],
  plan: null,
  leadIds: [],
  leftOut: [],
  emails: [],
  problems: [],
  revisions: 0,
};

/** The agents, in the order of a run without rewrites. */
export const NODES = [
  'research',
  'plan',
  'leads',
  'write',
  'review',
  'personalise',
  'build',
] as const;
export type AgentNode = (typeof NODES)[number];

export interface AgentLogLine {
  agent: AgentNode;
  text: string;
  at: string;
}

/** What one agent hands back: what it learned, what it did, and who goes next. */
export interface NodeResult {
  patch: Partial<AgentState>;
  note: string;
  next: AgentNode;
}
