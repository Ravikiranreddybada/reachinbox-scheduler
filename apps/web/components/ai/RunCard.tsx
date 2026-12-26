'use client';
import { Check, ChevronDown, Loader2, RotateCcw, Square } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/dates';
import type { AgentName, AgentRun } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { Badge, Button, buttonClass, Card, type Tone } from '../ui/primitives';
import { FactReview } from './LearnBusiness';

const AGENTS: Array<{ id: AgentName; name: string; doing: string }> = [
  { id: 'research', name: 'Researcher', doing: 'Reads your website and your facts' },
  { id: 'plan', name: 'Strategist', doing: 'Chooses the audience and the reason to answer' },
  { id: 'leads', name: 'Lead scout', doing: 'Chooses the leads that fit' },
  { id: 'write', name: 'Writer', doing: 'Writes the emails' },
  { id: 'review', name: 'Reviewer', doing: 'Checks every claim and sends back what is wrong' },
  { id: 'personalise', name: 'Personaliser', doing: 'Starts the first line of each lead' },
  { id: 'build', name: 'Builder', doing: 'Makes the draft campaign' },
];
const STATUS: Record<AgentRun['status'], { label: string; tone: Tone }> = {
  RUNNING: { label: 'Working', tone: 'primary' },
  DONE: { label: 'Ready to check', tone: 'success' },
  FAILED: { label: 'Stopped by a problem', tone: 'error' },
  CANCELLED: { label: 'Stopped', tone: 'neutral' },
};

function Steps({ run }: { run: AgentRun }) {
  const working = run.status === 'RUNNING';
  return (
    <ol className="space-y-3" aria-live="polite">
      {AGENTS.map((agent) => {
        const lines = run.log.filter((line) => line.agent === agent.id);
        const active = working && run.node === agent.id;
        if (!working && !lines.length) return null;
        return (
          <li key={agent.id} className="flex gap-3">
            <span
              className={cn(
                'mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs',
                active
                  ? 'bg-primary-200 text-primary-700'
                  : lines.length
                    ? 'bg-success-200 text-success-800'
                    : 'bg-neutral-200 text-neutral-500',
              )}
            >
              {active ? (
                <Loader2 size={13} className="animate-spin" aria-hidden />
              ) : (
                lines.length > 0 && <Check size={13} aria-hidden />
              )}
            </span>
            <div className="min-w-0 text-sm">
              <b className="font-semibold">{agent.name}</b>
              {active && <span className="sr-only"> (working)</span>}
              {lines.map((line) => (
                <p key={line.at} className="break-words text-neutral-600">
                  {line.text}
                </p>
              ))}
              {(active || !lines.length) && <p className="text-neutral-500">{agent.doing}…</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** One run: live progress while it works, then what it made and what needs a look. */
export function RunCard({
  run,
  open: startOpen,
  toReview = 0,
}: {
  run: AgentRun;
  open?: boolean;
  /** AI values in the workspace that wait for a person. */
  toReview?: number;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? Boolean(startOpen);
  const stop = useAction(() => send('POST', `/ai-runs/${run.id}/stop`), { success: 'Stopped.' });
  const retry = useAction(() => send('POST', `/ai-runs/${run.id}/retry`));
  const { label, tone } = STATUS[run.status];
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setChosen(!open)}
          className="flex min-w-0 basis-full items-center gap-2 text-left sm:flex-1 sm:basis-0"
        >
          <ChevronDown
            size={16}
            aria-hidden
            className={cn('shrink-0 transition-transform', !open && '-rotate-90')}
          />
          <span className="truncate font-semibold">{run.goal}</span>
        </button>
        <span className="text-xs text-neutral-500">{ago(run.createdAt)}</span>
        <Badge tone={tone}>{label}</Badge>
        {run.status === 'RUNNING' && (
          <Button size="sm" variant="soft" busy={stop.isPending} onClick={() => stop.mutate()}>
            <Square size={12} aria-hidden /> Stop
          </Button>
        )}
        {run.status === 'FAILED' && (
          <Button size="sm" busy={retry.isPending} onClick={() => retry.mutate()}>
            <RotateCcw size={13} aria-hidden /> Try Again
          </Button>
        )}
        {run.campaignId && toReview > 0 && run.log.some((line) => line.agent === 'personalise') && (
          <Link href="/ai-columns" className={buttonClass({ variant: 'soft', size: 'sm' })}>
            Approve First Lines
          </Link>
        )}
        {run.campaignId && (
          <Link
            href={`/campaign/${run.campaignId}#sequences`}
            className={buttonClass({ size: 'sm' })}
          >
            Check the Emails
          </Link>
        )}
      </div>
      {run.error && (
        <p role="status" className="mt-3 text-sm text-warning-600">
          {run.error}
          {run.status === 'RUNNING' && ' The agents wait and try again by themselves.'}
        </p>
      )}
      {open && (
        <div className="mt-4 space-y-5 border-t border-line/50 pt-4">
          <Steps run={run} />
          {run.problems.length > 0 && (
            <div className="rounded-xl bg-warning-100/40 p-3 text-sm">
              <b className="font-semibold">Look at this before you launch</b>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-neutral-700">
                {run.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </div>
          )}
          {run.leftOut.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">
                Leads left out ({run.leftOut.length})
              </summary>
              <ul className="mt-2 space-y-1 text-neutral-600">
                {run.leftOut.map((lead) => (
                  <li key={lead.email}>
                    {lead.email}: {lead.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {run.status !== 'RUNNING' && run.newFacts.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">
                Keep {run.newFacts.length} facts from your website
              </summary>
              <div className="mt-3">
                <FactReview facts={run.newFacts} />
              </div>
            </details>
          )}
        </div>
      )}
    </Card>
  );
}
