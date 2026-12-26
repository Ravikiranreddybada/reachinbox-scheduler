'use client';
import {
  BookOpen,
  Columns3,
  type LucideIcon,
  MessageSquareReply,
  Search,
  Sparkles,
  Tags,
  Terminal,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import type { AgentRuns, AiOverview } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Badge, Button, buttonClass, Card, Switch } from '../ui/primitives';
import { AgentForm } from './AgentForm';
import { LearnBusiness } from './LearnBusiness';
import { RunCard } from './RunCard';

const RUN_POLL_MS = 4_000;

function Tool({
  Icon,
  title,
  text,
  badge,
  children,
}: {
  Icon: LucideIcon;
  title: string;
  text: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <Icon size={16} className="shrink-0 text-primary-600" aria-hidden /> {title}
        <span className="ml-auto">{badge}</span>
      </h3>
      <p className="mt-1.5 mb-4 flex-1 text-sm text-neutral-600">{text}</p>
      <div className="flex items-center gap-3">{children}</div>
    </Card>
  );
}

const toolLink = buttonClass({ variant: 'soft', size: 'sm' });

function Tools({ state }: { state: AiOverview }) {
  const [learning, setLearning] = useState(false);
  const sort = useAction(
    (on: boolean) =>
      send('PATCH', '/account', {
        settings: on ? { autoTag: true, aiTag: true } : { aiTag: false },
      }),
    { success: 'Saved.' },
  );
  const drafts = useAction((on: boolean) => send('PUT', '/ai/reply-drafts', { on }), {
    success: (_result, on) =>
      on ? 'On for all campaigns. Each answer waits for you.' : 'Off for all campaigns.',
  });
  return (
    <section aria-labelledby="ai-tools" className="mt-8">
      <h2 id="ai-tools" className="mb-3 text-base font-semibold">
        More that AI does for you
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Tool
          Icon={BookOpen}
          title="Learn my business"
          text="AI reads your website and lists the facts. Every email and answer then uses them."
          badge={<Badge tone={state.facts ? 'success' : 'neutral'}>{state.facts} facts</Badge>}
        >
          <Button size="sm" variant="soft" onClick={() => setLearning(true)}>
            Read My Website
          </Button>
          <Link href="/settings/knowledge" className="text-sm text-primary-600 hover:underline">
            See facts
          </Link>
        </Tool>
        <Tool
          Icon={MessageSquareReply}
          title="Prepare answers to replies"
          text="AI writes an answer to each campaign reply from your facts. You approve it before it goes."
          badge={
            state.repliesToReview > 0 && (
              <Badge tone="warning">{state.repliesToReview} to review</Badge>
            )
          }
        >
          <Switch
            label="Prepare answers to replies"
            checked={state.replyDrafts}
            disabled={drafts.isPending}
            onChange={(on) => drafts.mutate(on)}
          />
          <Link href="/onebox" className="text-sm text-primary-600 hover:underline">
            Open Onebox
          </Link>
        </Tool>
        <Tool
          Icon={Tags}
          title="Sort replies"
          text="AI reads each reply and tags it, such as Interested or Not Interested. The text goes to Google Gemini."
        >
          <Switch
            label="Sort replies with AI"
            checked={state.sortReplies}
            disabled={sort.isPending}
            onChange={(on) => sort.mutate(on)}
          />
        </Tool>
        <Tool
          Icon={Columns3}
          title="Personal lines"
          text="AI writes one value per lead, such as a first line from the lead’s own website."
          badge={
            state.valuesToReview > 0 && (
              <Badge tone="warning">{state.valuesToReview} to review</Badge>
            )
          }
        >
          <Link href="/ai-columns" className={toolLink}>
            Open AI Columns
          </Link>
        </Tool>
        <Tool
          Icon={Search}
          title="Find leads in plain words"
          text="Type “founders in Berlin who opened”. AI turns it into filters over your own leads."
          badge={<Badge>{state.leads.toLocaleString()} leads</Badge>}
        >
          <Link href="/lead-finder" className={toolLink}>
            Open Lead Finder
          </Link>
        </Tool>
        <Tool
          Icon={Terminal}
          title="Tell SupMail what to do"
          text="Type “pause every campaign from sales@”. You see the plan first and approve it."
        >
          <Link href="/command" className={toolLink}>
            Open Command Centre
          </Link>
        </Tool>
      </div>
      <LearnBusiness open={learning} onClose={() => setLearning(false)} />
    </section>
  );
}

const Off = () => (
  <Empty
    title="Turn AI on"
    text="Add your own Gemini key. Google gives keys at aistudio.google.com. Then AI agents make campaigns, answers and personal lines for you."
  >
    <Link href="/settings/integration" className={buttonClass()}>
      <Sparkles size={15} aria-hidden /> Add Your Gemini Key
    </Link>
  </Empty>
);

/** Everything AI does, in one place: the campaign agents first, then the smaller helpers. */
export function AiScreen() {
  const overview = useApi<AiOverview>('/ai/overview');
  const runs = useApi<AgentRuns>('/ai-runs', undefined, (data) =>
    data?.items.some((run) => run.status === 'RUNNING') ? RUN_POLL_MS : false,
  );
  return (
    <Page
      title="AI Assistant"
      help={[
        'Say what you want in one or two sentences.',
        'Six AI agents read your website, choose leads, write the emails and check them.',
        'You get a draft campaign. Read it and launch it. AI never sends anything alone.',
      ]}
    >
      <Load query={overview}>
        {(state) =>
          state.enabled ? (
            <Load query={runs}>
              {({ items }) => {
                const working = items.find((run) => run.status === 'RUNNING');
                const earlier = items.filter((run) => run !== working);
                return (
                  <>
                    {working ? <RunCard run={working} open /> : <AgentForm state={state} />}
                    {earlier.length > 0 && (
                      <section aria-labelledby="ai-runs" className="mt-6 space-y-3">
                        <h2 id="ai-runs" className="text-base font-semibold">
                          What the agents made
                        </h2>
                        {earlier.map((run, index) => (
                          <RunCard
                            key={run.id}
                            run={run}
                            open={!working && index === 0}
                            toReview={index === 0 ? state.valuesToReview : 0}
                          />
                        ))}
                      </section>
                    )}
                    <Tools state={state} />
                  </>
                );
              }}
            </Load>
          ) : (
            <Off />
          )
        }
      </Load>
    </Page>
  );
}
