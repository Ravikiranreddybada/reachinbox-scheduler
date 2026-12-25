'use client';
import { orderSteps } from '@/lib/branches';
import { ArrowLeft, ArrowRight, ChevronLeft, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { shortDate } from '@/lib/format';
import type { CampaignDetail, Options, Preflight, Schedule, Sender } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useTestMode } from '../TestMode';
import { Page } from '../shell/Page';
import { Button, Card, IconButton } from '../ui/primitives';
import { CampaignLeads, LeadsStep } from './LeadsStep';
import { OptionsStep } from './OptionsStep';
import { findProblems, ReviewStep } from './ReviewStep';
import { ScheduleStep } from './ScheduleStep';
import { type DraftStep, draftSteps, SequenceStep } from './SequenceStep';
import { percent, StatusBadge } from './status';
import { BUILDER_STEPS, OVERVIEW, type StepId } from './steps';

interface Draft {
  steps: DraftStep[];
  schedule: Schedule;
  options: Options;
  senderIds: string[];
  tags: string[];
}
const draftOf = (campaign: CampaignDetail): Draft => ({
  steps: draftSteps(campaign.steps),
  schedule: campaign.schedule,
  options: campaign.options,
  senderIds: campaign.senderIds,
  tags: campaign.tags,
});
const isStep = (value: string): value is StepId =>
  value === OVERVIEW.id || BUILDER_STEPS.some((step) => step.id === value);

function Overview({ campaign }: { campaign: CampaignDetail }) {
  const { stats } = campaign;
  const cards = [
    { label: 'Leads', value: stats.leads },
    { label: 'Contacted', value: stats.contacted, rate: percent(stats.contacted, stats.leads) },
    { label: 'Sent', value: stats.sent },
    { label: 'Opened', value: stats.opened, rate: percent(stats.opened, stats.sent) },
    { label: 'Clicked', value: stats.clicked, rate: percent(stats.clicked, stats.sent) },
    { label: 'Replied', value: stats.replied, rate: percent(stats.replied, stats.contacted) },
    { label: 'Bounced', value: stats.bounced, rate: percent(stats.bounced, stats.sent) },
    { label: 'Opportunities', value: stats.opportunities },
  ];
  return (
    <div className="space-y-8">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {cards.map((card, index) => (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.04, duration: 0.35 }}
          >
            <Card className="p-4">
              <dt className="text-xs text-neutral-600">{card.label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">
                {card.value.toLocaleString()}
                {card.rate && (
                  <span className="ml-2 text-sm font-medium text-neutral-500">{card.rate}</span>
                )}
              </dd>
            </Card>
          </motion.div>
        ))}
      </dl>
      <CampaignLeads campaignId={campaign.id} />
    </div>
  );
}

function StepRail({
  steps,
  current,
  collapsed,
  onCollapse,
  onStep,
}: {
  steps: typeof BUILDER_STEPS;
  current: StepId;
  collapsed: boolean;
  onCollapse: () => void;
  onStep: (step: StepId) => void;
}) {
  const at = steps.findIndex((step) => step.id === current);
  return (
    <nav aria-label="Campaign steps" className={cn('shrink-0', collapsed ? 'lg:w-9' : 'lg:w-40')}>
      <div className="mb-3 hidden items-center justify-between lg:flex">
        {!collapsed && <span className="text-xs font-semibold">Steps</span>}
        <IconButton
          label={collapsed ? 'Show step names' : 'Hide step names'}
          className="size-7"
          onClick={onCollapse}
        >
          {collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </IconButton>
      </div>
      <ol className="flex gap-1 overflow-x-auto pb-2 lg:block lg:pb-0">
        {steps.map((step, index) => {
          const reached = index <= at;
          return (
            <li key={step.id} className="shrink-0">
              {index > 0 && (
                <span
                  aria-hidden
                  className={cn(
                    'ml-[13px] hidden h-7 w-0.5 transition-colors duration-500 lg:block',
                    reached ? 'bg-warning-500' : 'bg-neutral-300',
                  )}
                />
              )}
              <button
                type="button"
                aria-current={step.id === current ? 'step' : undefined}
                aria-label={step.label}
                onClick={() => onStep(step.id)}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg py-1 pr-2 font-medium transition-colors hover:text-ink',
                  step.id === current ? 'text-ink' : 'text-neutral-600',
                )}
              >
                <span
                  className={cn(
                    'grid size-7 shrink-0 place-items-center rounded-full transition-colors duration-500',
                    reached ? 'bg-warning-500 text-black' : 'bg-neutral-200 text-neutral-500',
                  )}
                >
                  <step.Icon size={15} aria-hidden />
                </span>
                {!collapsed && step.label}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Holds one editable copy of the campaign. Mount it again (new `key`) to reset the copy. */
export function Builder({ campaign }: { campaign: CampaignDetail }) {
  const router = useRouter();
  const launched = Boolean(campaign.launchedAt);
  const locked = campaign.status === 'ACTIVE';
  const steps = launched ? [OVERVIEW, ...BUILDER_STEPS] : BUILDER_STEPS;
  const [draft, setDraft] = useState(() => draftOf(campaign));
  const [saved, setSaved] = useState(draft);
  const [collapsed, setCollapsed] = useState(false);
  const [current, setCurrent] = useState<StepId>(() => {
    const hash = window.location.hash.slice(1);
    return isStep(hash) && (launched || hash !== OVERVIEW.id) ? hash : steps[0]!.id;
  });
  const dirty = draft !== saved;
  const set = (change: Partial<Draft>) => setDraft((value) => ({ ...value, ...change }));
  const go = (step: StepId) => {
    setCurrent(step);
    window.history.replaceState(null, '', `#${step}`);
    window.scrollTo({ top: 0 });
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function store() {
    if (!dirty || locked) return;
    const { steps: list, ...fields } = draft;
    const path = `/campaigns/${campaign.id}`;
    if (list !== saved.steps) {
      // The server stores main-path steps first. Same order here, so new IDs match below.
      const ordered = orderSteps(list);
      await send('PUT', `${path}/steps`, {
        steps: ordered.map(
          ({
            waitDays,
            condition,
            branch = 'A',
            branchOn = null,
            cc = [],
            bcc = [],
            variants,
          }) => ({
            waitDays,
            condition,
            branch,
            branchOn: branch === 'A' ? branchOn : null,
            cc,
            bcc,
            variants: variants.map(({ attachments = [], ...variant }) => ({
              ...variant,
              attachmentIds: attachments.map((file) => file.id),
            })),
          }),
        ),
      });
      // New variants get their IDs on the server. Read them, so the next save keeps them.
      const fresh = await send<CampaignDetail>('GET', path);
      const withIds = ordered.map((step, index) => ({
        ...step,
        variants: step.variants.map((variant, position) => ({
          ...variant,
          id: fresh.steps[index]?.variants[position]?.id,
        })),
      }));
      await send('PATCH', path, fields);
      const next = { ...draft, steps: withIds };
      setDraft(next);
      setSaved(next);
      return;
    }
    await send('PATCH', path, fields);
    setSaved(draft);
  }
  const save = useAction(store, { success: 'Campaign saved.' });
  const next = useAction(store, {
    onSuccess: () => {
      const at = steps.findIndex((step) => step.id === current);
      go(steps[at + 1]?.id ?? current);
    },
  });
  const launch = useAction(
    async () => {
      await store();
      await send('POST', `/campaigns/${campaign.id}/launch`);
    },
    { success: 'Campaign launched.', onSuccess: () => router.push('/campaigns') },
  );
  const test = useAction(
    async () => {
      if (!locked) await store();
      return send<{ to: string; lead: { email: string } }>(
        'POST',
        `/campaigns/${campaign.id}/test`,
        {},
      );
    },
    { success: (out) => `Test sent to ${out.to}, filled in with ${out.lead.email}.` },
  );
  const testMode = useTestMode();
  const mailboxes = useApi<{ items: Sender[] }>('/senders');
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const check = useAction(
    async () => {
      if (!locked) await store();
      return send<Preflight>('POST', `/campaigns/${campaign.id}/preflight`);
    },
    { onSuccess: setPreflight },
  );
  const runCheck = check.mutate;
  // Preflight runs each time the Review step opens, on the saved draft.
  useEffect(() => {
    if (current === 'review') runCheck();
  }, [current, runCheck]);
  const pause = useAction(() => send('POST', `/campaigns/${campaign.id}/pause`), {
    success: 'Campaign paused.',
  });
  const cancel = useAction(() => send('POST', `/campaigns/${campaign.id}/cancel`), {
    success: 'Waiting emails cancelled.',
  });

  const step = steps.find((item) => item.id === current)!;
  const at = steps.indexOf(step);
  const problems = findProblems({
    leads: campaign.leadCount,
    steps: draft.steps,
    schedule: draft.schedule,
    options: draft.options,
    senders: draft.senderIds.length,
  });
  const scheduleOk = !problems.some((problem) => problem.text.startsWith('Check the days'));
  const forward = () => {
    if (current === 'schedule' && !scheduleOk) return void toast.error('Check the days and hours.');
    next.mutate();
  };

  return (
    <Page
      lead={
        <Link
          href="/campaigns"
          aria-label="Back to campaigns"
          className="rounded-md p-1 hover:bg-panel"
        >
          <ChevronLeft size={18} />
        </Link>
      }
      title={
        <>
          {campaign.name}
          <span className="ml-2 hidden text-xs font-normal text-neutral-500 md:inline">
            Created {shortDate(campaign.createdAt)}
          </span>
        </>
      }
    >
      <div className="mb-5 flex flex-wrap items-center gap-2 text-neutral-600">
        Current Progress <StatusBadge status={campaign.status} />
        {campaign.pausedReason && <span className="text-warning-600">{campaign.pausedReason}</span>}
        {locked && (
          <>
            <span className="ml-auto">Pause the campaign to change it.</span>
            <Button
              size="sm"
              variant="soft"
              busy={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              Cancel Waiting Emails
            </Button>
            <Button size="sm" busy={pause.isPending} onClick={() => pause.mutate()}>
              Pause
            </Button>
          </>
        )}
      </div>
      <div className="flex flex-col gap-6 lg:flex-row">
        <StepRail
          steps={steps}
          current={current}
          collapsed={collapsed}
          onCollapse={() => setCollapsed((value) => !value)}
          onStep={go}
        />
        <section className="mx-auto w-full max-w-5xl min-w-0">
          <motion.div
            key={current}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="min-h-[66dvh] pb-8"
          >
            <h2 className="text-[28px] leading-tight font-semibold tracking-[-.56px]">
              {step.title}
            </h2>
            <p className="mt-1 mb-6 text-neutral-600">{step.text}</p>
            {current === 'overview' && <Overview campaign={campaign} />}
            {current === 'leads' && (
              <LeadsStep campaignId={campaign.id} count={campaign.leadCount} />
            )}
            {current === 'sequences' && (
              <SequenceStep
                campaignId={campaign.id}
                steps={draft.steps}
                onChange={(list) => set({ steps: list })}
                stats={campaign.variantStats}
                locked={locked}
              />
            )}
            <fieldset disabled={locked} className="contents">
              {current === 'schedule' && (
                <ScheduleStep value={draft.schedule} onChange={(schedule) => set({ schedule })} />
              )}
              {current === 'options' && (
                <OptionsStep
                  value={draft.options}
                  onChange={(options) => set({ options })}
                  senderIds={draft.senderIds}
                  onSenders={(senderIds) => set({ senderIds })}
                  tags={draft.tags}
                  onTags={(tags) => set({ tags })}
                />
              )}
            </fieldset>
            {current === 'review' && (
              <ReviewStep
                leads={campaign.leadCount}
                steps={draft.steps}
                schedule={draft.schedule}
                options={draft.options}
                senders={draft.senderIds.length}
                problems={problems}
                onEdit={go}
                onTest={() => test.mutate()}
                testing={test.isPending}
                preflight={preflight}
                reachesNobody={
                  testMode &&
                  Boolean(
                    mailboxes.data?.items.some(
                      (sender) =>
                        draft.senderIds.includes(sender.id) &&
                        !sender.smtpConfigured &&
                        !sender.oauthProvider,
                    ),
                  )
                }
                checking={check.isPending}
                onCheck={() => check.mutate()}
              />
            )}
          </motion.div>
          <footer className="sticky bottom-0 z-10 flex items-center gap-2 border-t border-line/70 bg-canvas py-3 max-md:bottom-16">
            {at > 0 && (
              <Button variant="panel" onClick={() => go(steps[at - 1]!.id)}>
                <ArrowLeft size={14} aria-hidden /> Go back
              </Button>
            )}
            <span className="flex-1" />
            {!locked && (
              <Button
                variant="ghost"
                disabled={!dirty || !scheduleOk}
                busy={save.isPending}
                onClick={() => save.mutate()}
              >
                {dirty ? 'Save as draft' : 'Saved'}
              </Button>
            )}
            {current === 'review' ? (
              !locked && (
                <Button
                  busy={launch.isPending}
                  disabled={problems.length > 0 || Boolean(preflight?.problems.length)}
                  onClick={() => launch.mutate()}
                >
                  {launched ? 'Resume campaign' : 'Publish campaign'}
                </Button>
              )
            ) : (
              <Button busy={next.isPending} onClick={forward}>
                Continue <ArrowRight size={14} aria-hidden />
              </Button>
            )}
          </footer>
        </section>
      </div>
    </Page>
  );
}
