'use client';
import { ArrowRight, CircleAlert, CircleCheck, Pencil, Send } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { countOf } from '@/lib/format';
import { plainText } from '@/lib/content';
import { DAYS } from '@/lib/dates';
import type { Options, Preflight, Schedule } from '@/lib/models';
import { Button, Card, IconButton } from '../ui/primitives';
import { TestModeBar } from '../TestMode';
import { PreflightCard } from './PreflightCard';
import type { DraftStep } from './SequenceStep';
import type { StepId } from './steps';

export interface Problem {
  step: StepId;
  text: string;
}

/** What still blocks the launch. The API checks the same rules again. */
export function findProblems(input: {
  leads: number;
  steps: DraftStep[];
  schedule: Schedule;
  options: Options;
  senders: number;
}): Problem[] {
  const { leads, steps, schedule, options, senders } = input;
  const tracked = (condition: string) =>
    options.textOnly !== 'all' &&
    (condition.endsWith('OPENED') ? options.openTracking : options.linkTracking);
  const live = steps.map((step) => step.variants.filter((variant) => variant.enabled));
  const problems: Array<Problem | false> = [
    leads === 0 && { step: 'leads', text: 'Add one lead or more.' },
    steps.length === 0 && { step: 'sequences', text: 'Write one email or more.' },
    live.some((variants) => variants.some((variant) => !variant.body.trim())) && {
      step: 'sequences',
      text: 'One email has no text.',
    },
    Boolean(live[0]?.some((variant) => !variant.subject.trim())) && {
      step: 'sequences',
      text: 'The first email needs a subject.',
    },
    steps.some(
      ({ condition = 'ALWAYS' }, index) =>
        index > 0 && condition !== 'ALWAYS' && !tracked(condition),
    ) && {
      step: 'options',
      text: 'A step has a condition. Turn on open or link tracking for it.',
    },
    (!schedule.days.length || schedule.from >= schedule.to) && {
      step: 'schedule',
      text: 'Check the days and the hours.',
    },
    Boolean(schedule.endsAt && Date.parse(schedule.endsAt) < Date.now()) && {
      step: 'schedule',
      text: 'The end date is in the past.',
    },
    senders === 0 && { step: 'options', text: 'Choose one email account or more.' },
  ];
  return problems.filter((problem): problem is Problem => problem !== false);
}

export function ReviewStep({
  leads,
  steps,
  schedule,
  options,
  senders,
  problems,
  onEdit,
  onTest,
  testing,
  preflight,
  reachesNobody,
  checking,
  onCheck,
}: {
  leads: number;
  steps: DraftStep[];
  schedule: Schedule;
  options: Options;
  senders: number;
  problems: Problem[];
  onEdit: (step: StepId) => void;
  onTest: () => void;
  testing: boolean;
  preflight: Preflight | null;
  reachesNobody: boolean;
  checking: boolean;
  onCheck: () => void;
}) {
  const router = useRouter();
  const versions = steps.reduce((sum, step) => sum + step.variants.length, 0);
  const on = [
    options.stopOnReply && 'stop on reply',
    options.bounceProtection && 'bounce protection',
    options.unsubscribeLink && 'unsubscribe link',
    options.openTracking && 'open tracking',
    options.linkTracking && 'link tracking',
  ].filter(Boolean);
  const unfilled = steps.some((step) =>
    step.variants.some((variant) =>
      /\[[^\]]+\]/.test(`${variant.subject} ${plainText(variant.body)}`),
    ),
  );
  const rows: Array<{ step: StepId; title: string; lines: string[] }> = [
    { step: 'leads', title: 'Leads', lines: [countOf(leads, 'lead')] },
    {
      step: 'sequences',
      title: 'Sequence',
      lines: [`${steps.length} emails, ${versions} versions`],
    },
    {
      step: 'schedule',
      title: 'Schedule',
      lines: [
        `${schedule.from} to ${schedule.to}, ${schedule.timezone}`,
        [...schedule.days]
          .sort()
          .map((day) => DAYS[day]!.slice(0, 3))
          .join(', '),
      ],
    },
    {
      step: 'options',
      title: 'Sending',
      lines: [
        `${countOf(senders, 'email account')}, up to ${options.dailyLimit.toLocaleString()} emails per day`,
        on.length ? `On: ${on.join(', ')}` : 'No extra protection is on',
      ],
    },
  ];
  return (
    <div className="space-y-4">
      {reachesNobody && (
        <TestModeBar text="Test mode: emails from mailboxes that are not connected reach nobody." />
      )}
      <Card className="divide-y divide-line/40 px-5">
        {rows.map((row) => (
          <div key={row.step} className="flex items-center justify-between gap-4 py-4">
            <div>
              <h3 className="font-semibold">{row.title}</h3>
              {row.lines.map((line) => (
                <p key={line} className="text-xs text-neutral-600">
                  {line}
                </p>
              ))}
            </div>
            <IconButton
              label={`Edit ${row.title}`}
              className="bg-panel"
              onClick={() => onEdit(row.step)}
            >
              <Pencil size={14} />
            </IconButton>
          </div>
        ))}
      </Card>
      <PreflightCard report={preflight} busy={checking} onCheck={onCheck} />
      <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h3 className="font-semibold">Send a test email</h3>
          <p className="mt-1 max-w-md text-xs text-neutral-600">
            Sends email 1 to your own address from the first account, with the first lead&apos;s
            values filled in. Tracking and the unsubscribe link are left out. No lead is contacted.
          </p>
        </div>
        <Button
          variant="soft"
          busy={testing}
          disabled={leads === 0 || senders === 0 || !steps.length}
          onClick={onTest}
        >
          <Send size={14} aria-hidden /> Send test
        </Button>
      </Card>
      {unfilled && (
        <button
          type="button"
          onClick={() => onEdit('sequences')}
          className="flex w-full items-center gap-2 rounded-2xl border border-warning-300 bg-warning-50 p-4 text-left"
        >
          <CircleAlert size={16} className="shrink-0 text-warning-600" aria-hidden />
          An email still has words in [brackets]. People will see them. Click to edit.
        </button>
      )}
      {problems.length > 0 ? (
        <Card className="border-warning-300 bg-warning-50 p-5">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <CircleAlert size={16} className="text-warning-600" aria-hidden /> Fix this before you
            launch
          </h3>
          <ul className="space-y-1">
            {problems.map((problem) => (
              <li key={problem.text}>
                <button
                  type="button"
                  className="flex items-center gap-2 text-left hover:underline"
                  onClick={() => onEdit(problem.step)}
                >
                  {problem.text} <ArrowRight size={13} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-primary-50 to-card p-5">
          <div>
            <h3 className="flex items-center gap-2 font-semibold">
              <CircleCheck size={16} className="text-success-600" aria-hidden /> Ready to launch
            </h3>
            <p className="mt-1 text-xs text-neutral-600">
              You can first send the text to your own test mailboxes and see where it lands.
            </p>
          </div>
          <Button variant="soft" onClick={() => router.push('/inbox-placement')}>
            Run Test <ArrowRight size={14} aria-hidden />
          </Button>
        </Card>
      )}
    </div>
  );
}
