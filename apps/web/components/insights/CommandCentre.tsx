'use client';
import { Check, Send, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import { ago } from '@/lib/dates';
import type { CommandPlan, CommandStatus, List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Badge, Button, Card, Textarea, type Tone } from '../ui/primitives';

const EXAMPLES = [
  'Pause every campaign sending from sales@',
  'Resume the campaign called Spring outreach',
  'Block acme.com and spam@example.org',
  'Create a campaign called Autumn follow-up',
];
const STATUS: Record<CommandStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Waiting for you', tone: 'warning' },
  RUNNING: { label: 'Running', tone: 'primary' },
  DONE: { label: 'Done', tone: 'success' },
  FAILED: { label: 'Stopped on an error', tone: 'error' },
  CANCELLED: { label: 'Not run', tone: 'neutral' },
};

function Plan({ plan }: { plan: CommandPlan }) {
  const approve = useAction(() => send('POST', `/commands/${plan.id}/approve`), {
    success: 'The plan ran.',
  });
  const cancel = useAction(() => send('POST', `/commands/${plan.id}/cancel`), {
    success: 'Plan cancelled.',
  });
  const sends = plan.steps.some((step) => step.sends);
  const waiting = plan.status === 'DRAFT';
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-semibold">{plan.request}</p>
        <Badge tone={STATUS[plan.status].tone}>{STATUS[plan.status].label}</Badge>
        <span className="text-xs text-neutral-600">
          {ago(plan.createdAt)} · {plan.planner === 'ai' ? 'planned with AI' : 'planned by rules'}
        </span>
      </div>
      {plan.steps.length > 0 && (
        <ol className="mt-3 space-y-1.5 text-sm">
          {plan.steps.map((step, index) => {
            const result = plan.results[index];
            return (
              <li key={index} className="flex items-center gap-2">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-panel text-xs">
                  {result ? (
                    result.ok ? (
                      <Check size={12} aria-label="Done" />
                    ) : (
                      <X size={12} aria-label="Failed" />
                    )
                  ) : (
                    index + 1
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{step.title}</span>
                {step.sends && <Badge tone="warning">Sends email</Badge>}
                {result && !result.ok && (
                  <span className="text-xs text-error-600">Error {result.status || ''}</span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {plan.note && <p className="mt-3 text-sm text-neutral-600">{plan.note}</p>}
      {waiting && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {sends && (
            <p className="flex items-center gap-1.5 text-xs text-warning-600">
              <TriangleAlert size={14} aria-hidden /> Approving can start emails going out.
            </p>
          )}
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" busy={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel
            </Button>
            <Button
              busy={approve.isPending}
              disabled={!plan.mine}
              title={plan.mine ? undefined : 'Only the person who made this plan can approve it'}
              onClick={() => approve.mutate()}
            >
              Approve and run
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

export function CommandCentre() {
  const [text, setText] = useState('');
  const plans = useApi<List<CommandPlan>>('/commands');
  const plan = useAction(() => send('POST', '/commands', { request: text.trim() }), {
    success: 'Here is the plan. Nothing has run yet.',
    onSuccess: () => setText(''),
  });
  return (
    <Page
      title="Command Centre"
      help={[
        'Type what you want in your own words.',
        'Read the plan. It is a list of the same actions the app and API already have.',
        'Nothing runs until you approve it. The first error stops the plan.',
      ]}
    >
      <div className="mx-auto max-w-3xl space-y-4 pb-10">
        <Card className="p-4">
          <label htmlFor="command" className="mb-1.5 block text-sm font-semibold">
            What should happen?
          </label>
          <Textarea
            id="command"
            className="min-h-20"
            maxLength={600}
            placeholder={EXAMPLES[0]}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                className="rounded-full bg-panel px-3 py-1 text-xs text-neutral-700 hover:text-ink"
                onClick={() => setText(example)}
              >
                {example}
              </button>
            ))}
            <Button
              className="ml-auto"
              busy={plan.isPending}
              disabled={text.trim().length < 3}
              onClick={() => plan.mutate()}
            >
              <Send size={15} aria-hidden /> Make a plan
            </Button>
          </div>
        </Card>
        <Load query={plans}>
          {({ items }) =>
            items.length ? (
              <div className="space-y-3">
                {items.map((item) => (
                  <Plan key={item.id} plan={item} />
                ))}
              </div>
            ) : (
              <Empty
                title="No plans yet"
                text="Try one of the examples above. You will see the plan before anything happens."
              />
            )
          }
        </Load>
      </div>
    </Page>
  );
}
