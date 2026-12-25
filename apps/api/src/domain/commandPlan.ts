import { ACTIONS, actionNamed, toApiCall } from './actions.js';
import { blockEntry } from './moveIn.js';

/**
 * Command centre (#01): turns a typed request into a plan of API calls. The
 * rules below handle the common requests without AI; the AI planner (when a
 * key is set) can use any action in the list. A plan is only a list: nothing
 * runs until the person approves it.
 */
export interface PlanStep {
  action: string;
  title: string;
  input: Record<string, unknown>;
  sends: boolean;
}

export interface CampaignFacts {
  id: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  senders: string[];
}

export const MAX_STEPS = 25;

export const EXAMPLES = [
  'Pause every campaign sending from sales@',
  'Resume the campaign called Spring outreach',
  'Block acme.com and spam@example.org',
  'Create a campaign called Autumn follow-up',
];

/** Checks that a step is a real action with valid input, and fills its title. */
export function makeStep(action: string, input: Record<string, unknown>, title?: string): PlanStep {
  const found = actionNamed(action);
  if (!found) throw new Error(`Unknown action: ${action}`);
  toApiCall(found, input); // throws a ZodError when the input is wrong
  return { action, title: title ?? found.title, input, sends: Boolean(found.sends) };
}

const WORDS: Array<{ verb: 'pause' | 'resume' | 'launch'; pattern: RegExp }> = [
  { verb: 'pause', pattern: /\b(pause|stop|halt|hold)\b/ },
  { verb: 'resume', pattern: /\b(resume|restart|unpause|continue)\b/ },
  { verb: 'launch', pattern: /\b(launch|start|begin|go live with)\b/ },
];
const FROM_STATUS = { pause: 'ACTIVE', resume: 'PAUSED', launch: 'DRAFT' } as const;
const TARGET: Record<'pause' | 'resume' | 'launch', string> = {
  pause: 'pause_campaign',
  resume: 'resume_campaign',
  launch: 'launch_campaign',
};

/** The text between quotes, or after "called" / "named". */
function namedIn(text: string): string | null {
  const quoted = text.match(/["“'‘]([^"”'’]{1,120})["”'’]/);
  if (quoted) return quoted[1]!.trim();
  const after = text.match(
    /\b(?:called|named|titled)\s+(.{1,120}?)(?:\s+(?:campaign|sending|from|using)\b|[.?!]?$)/i,
  );
  return after ? after[1]!.trim() : null;
}

/** A mailbox address, or the start of one ("sales@"), after "from" or "using". */
function senderIn(text: string): string | null {
  const match = text.match(/\b(?:from|using|via|on)\s+([\w.+-]*@[\w.-]*)/i);
  return match ? match[1]!.toLowerCase() : null;
}

export interface RuleResult {
  steps: PlanStep[];
  note: string;
}

/** Rule planner. Returns null when no rule fits, so the AI planner can try. */
export function planWithRules(request: string, campaigns: CampaignFacts[]): RuleResult | null {
  const text = request.trim();
  const lower = text.toLowerCase();

  const create = text.match(
    /\bcreate\b.*?\bcampaign\b.*?\b(?:called|named|titled)\s+["“']?(.{1,120}?)["”']?[.?!]?$/i,
  );
  if (create) {
    return {
      steps: [makeStep('create_campaign', { name: create[1]!.trim() })],
      note: 'The new campaign is a draft. It sends nothing until it is launched.',
    };
  }

  if (/\bblock\b/.test(lower)) {
    const tokens = text
      .replace(/^.*?\bblock\b/i, '')
      .split(/[\s,;]+|\band\b/i)
      .map((token) => blockEntry(token.replace(/^["'(]+|["'.)]+$/g, '')))
      .filter((entry): entry is string => Boolean(entry));
    const entries = [...new Set(tokens)];
    if (!entries.length) return null;
    return {
      steps: [
        makeStep(
          'block_entries',
          { entries },
          `Block ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`,
        ),
      ],
      note: 'Nobody on this list is emailed again. Emails already waiting to go to them are cancelled.',
    };
  }

  const verb = WORDS.find(({ pattern }) => pattern.test(lower));
  if (verb && /\bcampaigns?\b/.test(lower)) {
    const wanted = FROM_STATUS[verb.verb];
    const sender = senderIn(text);
    const name = namedIn(text);
    const all = /\b(every|all|each)\b/.test(lower);
    if (!all && !name && !sender) return null;
    let pool = campaigns;
    if (sender)
      pool = pool.filter((c) =>
        c.senders.some((address) => address.toLowerCase().includes(sender)),
      );
    if (name) pool = pool.filter((c) => c.name.toLowerCase().includes(name.toLowerCase()));
    const matches = pool.filter((c) => c.status === wanted);
    const skipped = pool.length - matches.length;
    const steps = matches
      .slice(0, MAX_STEPS)
      .map((c) =>
        makeStep(TARGET[verb.verb], { campaignId: c.id }, `${titleOf(verb.verb)} “${c.name}”`),
      );
    const left = matches.length - steps.length;
    const parts = [
      steps.length ? '' : `No ${wanted.toLowerCase()} campaign matches.`,
      skipped
        ? `${skipped} matching campaign${skipped === 1 ? ' is' : 's are'} not ${wanted.toLowerCase()}, so left alone.`
        : '',
      left > 0 ? `${left} more match than one plan holds. Run it again after this one.` : '',
    ].filter(Boolean);
    return { steps, note: parts.join(' ') };
  }
  return null;
}

const titleOf = (verb: 'pause' | 'resume' | 'launch') =>
  ({ pause: 'Pause', resume: 'Resume', launch: 'Launch' })[verb];

/** Every action name, for the AI planner's choice. */
export const ACTION_NAMES = ACTIONS.map((action) => action.name) as [string, ...string[]];
