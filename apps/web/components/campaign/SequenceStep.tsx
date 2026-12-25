'use client';
import { DragDropProvider } from '@dnd-kit/react';
import { isSortable, useSortable } from '@dnd-kit/react/sortable';
import {
  ArrowRightLeft,
  Copy,
  Eye,
  GitBranch,
  GripVertical,
  Mail,
  PencilLine,
  Plus,
  Sparkles,
  Trash2,
  WandSparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { branchOf, copyRestToBranch, copyStep, moveStep, moveWithin } from '@/lib/branches';
import { cn } from '@/lib/cn';
import { checkContent, hasChoices, plainText, preview, spin } from '@/lib/content';
import type {
  BranchRule,
  CampaignLead,
  Paged,
  Step,
  StepCondition,
  Variant,
  VariantStats,
} from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { CATEGORIES, STARTERS } from '@/lib/starters';
import { MailEditor } from '../editor/MailEditor';
import { Modal, Popover } from '../ui/overlay';
import {
  Button,
  Card,
  Field,
  IconButton,
  Input,
  NativeSelect,
  PillTabs,
  Switch,
  Textarea,
} from '../ui/primitives';
import { percent } from './status';
import { StepFiles } from './StepFiles';
import { TagInput } from '../ui/TagInput';

/** `key` keeps React and drag and drop stable while a step has no ID yet. */
export type DraftStep = Step & { key: string };
const MAX_STEPS = 20;
const MAX_VARIANTS = 26;
export const draftSteps = (steps: Step[]): DraftStep[] =>
  steps.map((step) => ({ ...step, key: step.id ?? crypto.randomUUID() }));
const blankVariant = (): Variant => ({ subject: '', body: '', enabled: true });
const blankStep = (waitDays: number, branch: 'A' | 'B' = 'A'): DraftStep => ({
  key: crypto.randomUUID(),
  waitDays,
  branch,
  variants: [blankVariant()],
});
const RULES: Array<{ value: BranchRule | ''; label: string }> = [
  { value: '', label: 'No branch' },
  { value: 'OPENED', label: 'Opened → branch B' },
  { value: 'CLICKED', label: 'Clicked → branch B' },
  { value: 'REPLIED', label: 'Replied → branch B' },
];
/** What GET /ai returns. The key itself never reaches the browser. */
export interface AiState {
  enabled: boolean;
  source: 'workspace' | 'server' | null;
  keySetAt: string | null;
  languages: string[];
}
const CONDITIONS: Array<{ value: StepCondition; label: string }> = [
  { value: 'ALWAYS', label: 'always send' },
  { value: 'OPENED', label: 'if opened' },
  { value: 'NOT_OPENED', label: 'if not opened' },
  { value: 'CLICKED', label: 'if clicked' },
  { value: 'NOT_CLICKED', label: 'if not clicked' },
];
const letter = (index: number) => String.fromCharCode(65 + index);
const SAMPLE = {
  email: 'maya@example.com',
  firstName: 'Maya',
  lastName: 'Lindqvist',
  company: 'Example AB',
  title: 'Head of Sales',
  location: 'Stockholm',
};

function LanguageSelect({
  languages,
  value,
  onChange,
}: {
  languages: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Language">
      <NativeSelect value={value} onChange={(event) => onChange(event.target.value)}>
        {languages.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </NativeSelect>
    </Field>
  );
}

function AiWriter({
  open,
  onClose,
  step,
  languages,
  language,
  onLanguage,
  onDraft,
}: {
  open: boolean;
  onClose: () => void;
  step: number;
  languages: string[];
  language: string;
  onLanguage: (value: string) => void;
  onDraft: (draft: { subject: string; body: string }) => void;
}) {
  const [offer, setOffer] = useState('');
  const [audience, setAudience] = useState('');
  const write = useAction(
    () =>
      send<{ subject: string; body: string }>('POST', '/ai/sequence', {
        offer: offer.trim(),
        audience: audience.trim(),
        step,
        language,
      }),
    {
      onSuccess: (draft) => {
        onDraft(draft);
        onClose();
      },
    },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Write with AI"
      description="You get a draft. Read it and change it before you launch."
      footer={
        <Button
          busy={write.isPending}
          disabled={offer.trim().length < 10}
          onClick={() => write.mutate()}
        >
          <Sparkles size={14} aria-hidden /> Write Draft
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="What do you offer?" hint="10 characters or more">
          <Textarea
            value={offer}
            maxLength={2000}
            onChange={(event) => setOffer(event.target.value)}
          />
        </Field>
        <Field label="Who gets the email?">
          <Input
            value={audience}
            maxLength={500}
            onChange={(event) => setAudience(event.target.value)}
          />
        </Field>
        <LanguageSelect languages={languages} value={language} onChange={onLanguage} />
      </div>
    </Modal>
  );
}

/** First screen of an empty sequence: choose a way, then a starting text. */
function StartingPoint({
  aiEnabled,
  onAi,
  onStart,
}: {
  aiEnabled: boolean;
  onAi: () => void;
  onStart: (steps: DraftStep[]) => void;
}) {
  const [picking, setPicking] = useState(false);
  const [category, setCategory] = useState('All');
  if (!picking) {
    const ways = [
      {
        title: 'Write with AI',
        text: aiEnabled
          ? 'Get a draft with variables, then edit it.'
          : 'Off. Add an Anthropic key in Settings › Integrations to use it.',
        Icon: WandSparkles,
        onClick: onAi,
        disabled: !aiEnabled,
      },
      {
        title: 'Start from scratch',
        text: 'Use a starting text, or write everything yourself.',
        Icon: PencilLine,
        onClick: () => setPicking(true),
        disabled: false,
      },
    ];
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        {ways.map(({ title, text, Icon, onClick, disabled }) => (
          <button
            key={title}
            type="button"
            disabled={disabled}
            onClick={onClick}
            className="flex items-center gap-4 rounded-2xl border border-line/70 p-5 text-left transition-colors hover:border-primary-500 hover:bg-primary-50 disabled:pointer-events-none disabled:opacity-50"
          >
            <Icon size={20} className="shrink-0" aria-hidden />
            <span>
              <b className="block font-semibold">{title}</b>
              <span className="text-neutral-600">{text}</span>
            </span>
          </button>
        ))}
      </div>
    );
  }
  const shown = STARTERS.filter((item) => category === 'All' || item.category === category);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <PillTabs
          label="Template category"
          value={category}
          onChange={setCategory}
          items={CATEGORIES.map((value) => ({ value, label: value }))}
        />
        <Button variant="panel" onClick={() => setPicking(false)}>
          Choose a different way
        </Button>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <button
          type="button"
          onClick={() => onStart([blankStep(0)])}
          className="flex min-h-28 items-center justify-center gap-2 rounded-2xl border border-dashed border-primary-500 bg-primary-50 font-semibold transition-colors hover:bg-primary-100"
        >
          <Plus size={16} aria-hidden /> Create from scratch
        </button>
        {shown.map((item) => (
          <button
            key={item.name}
            type="button"
            onClick={() => onStart(draftSteps(item.steps))}
            className="min-h-28 rounded-2xl border border-line/70 p-4 text-left transition-colors hover:border-neutral-500 hover:bg-panel"
          >
            <b className="block font-semibold">{item.name}</b>
            <span className="text-neutral-600">{item.summary}</span>
            <span className="mt-4 block text-xs text-neutral-500">
              {item.steps.length} {item.steps.length === 1 ? 'email' : 'emails'} • {item.category}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

function StepCard({
  step,
  index,
  label,
  first,
  selected,
  variant,
  stats,
  locked,
  onSelect,
  onChange,
  onRemove,
  onMove,
  onCopy,
}: {
  step: DraftStep;
  /** Place inside its own path, for drag and drop. */
  index: number;
  label: string;
  /** The very first email of the sequence: no wait and no condition. */
  first: boolean;
  selected: boolean;
  variant: number;
  stats: VariantStats[];
  locked: boolean;
  onSelect: (variant: number) => void;
  onChange: (step: DraftStep) => void;
  onRemove?: () => void;
  onMove?: () => void;
  onCopy: () => void;
}) {
  const { ref, handleRef, isDragging } = useSortable({ id: step.key, index, disabled: locked });
  const inB = branchOf(step) === 'B';
  const other = inB ? 'the main path' : 'branch B';
  return (
    <li ref={ref} className={cn('relative', isDragging && 'z-10 opacity-70')}>
      {!first && (
        <div className="flex flex-wrap items-center gap-2 py-2 pl-5 text-xs text-neutral-600">
          <span className="h-8 w-px bg-line" aria-hidden />
          Wait
          <Input
            type="number"
            min={0}
            max={90}
            aria-label={`Days to wait before ${label}`}
            className="h-8 w-16"
            disabled={locked}
            value={step.waitDays}
            onChange={({ target }) =>
              onChange({ ...step, waitDays: Math.min(90, Math.max(0, Number(target.value) || 0)) })
            }
          />
          {inB && index === 0 ? 'days after the last email, then' : 'days, then'}
          <NativeSelect
            aria-label={`Condition of ${label}`}
            className="h-8 basis-full text-xs"
            disabled={locked}
            value={step.condition ?? 'ALWAYS'}
            onChange={({ target }) =>
              onChange({ ...step, condition: target.value as StepCondition })
            }
          >
            {CONDITIONS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      <Card className={cn('p-3 transition-colors', selected && 'border-primary-500')}>
        <div className="mb-2 flex items-center gap-1.5">
          <button
            ref={handleRef}
            type="button"
            aria-label={`Move ${label}`}
            disabled={locked}
            className="cursor-grab p-1 text-neutral-500 active:cursor-grabbing disabled:opacity-30"
          >
            <GripVertical size={14} />
          </button>
          <Mail size={14} aria-hidden />
          <b className="flex-1 font-semibold">{label}</b>
          {!locked && (
            <IconButton label={`Copy ${label} to ${other}`} className="size-7" onClick={onCopy}>
              <Copy size={13} />
            </IconButton>
          )}
          {onMove && !locked && (
            <IconButton label={`Move ${label} to ${other}`} className="size-7" onClick={onMove}>
              <ArrowRightLeft size={13} />
            </IconButton>
          )}
          {onRemove && !locked && (
            <IconButton label={`Delete ${label}`} className="size-7" onClick={onRemove}>
              <Trash2 size={13} />
            </IconButton>
          )}
        </div>
        <ul className="space-y-1">
          {step.variants.map((item, position) => {
            const result = stats.find((row) => row.variantId === item.id);
            return (
              <li key={item.id ?? position}>
                <button
                  type="button"
                  aria-current={selected && variant === position}
                  onClick={() => onSelect(position)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-panel',
                    selected && variant === position && 'bg-panel',
                    !item.enabled && 'opacity-50',
                  )}
                >
                  <span className="grid size-5 shrink-0 place-items-center rounded bg-primary-100 text-xs font-bold text-primary-700">
                    {letter(position)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {item.subject || (first ? 'No subject yet' : 'Same subject as before')}
                    </span>
                    {result && result.sent > 0 && (
                      <span className="block text-xs text-neutral-500">
                        {result.sent} sent · {percent(result.opened, result.sent)} opened ·{' '}
                        {percent(result.replied, result.sent)} replied
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {!locked && step.variants.length < MAX_VARIANTS && (
          <button
            type="button"
            className="mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs font-semibold text-primary-600 hover:bg-panel"
            onClick={() => {
              onChange({ ...step, variants: [...step.variants, blankVariant()] });
              onSelect(step.variants.length);
            }}
          >
            <Plus size={13} aria-hidden /> Add New Variant
          </button>
        )}
        {!inB && (
          <label className="mt-2 flex items-center gap-2 border-t border-line/50 pt-2 text-xs text-neutral-600">
            <GitBranch size={13} aria-hidden />
            <span className="sr-only">Branch rule after {label}</span>
            <NativeSelect
              className="h-8 flex-1 text-xs"
              disabled={locked}
              value={step.branchOn ?? ''}
              onChange={({ target }) =>
                onChange({ ...step, branchOn: (target.value || null) as BranchRule | null })
              }
            >
              {RULES.map(({ value, label: text }) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
      </Card>
    </li>
  );
}

/** CC and BCC for one step, on top of the campaign's own lists in Options. */
function StepCopies({
  step,
  label,
  locked,
  onChange,
}: {
  step: DraftStep;
  label: string;
  locked: boolean;
  onChange: (step: DraftStep) => void;
}) {
  const cc = step.cc ?? [];
  const bcc = step.bcc ?? [];
  const count = cc.length + bcc.length;
  return (
    <details className="mt-3 rounded-lg bg-panel px-3 py-2 text-sm" open={count > 0}>
      <summary className="cursor-pointer font-semibold">
        CC and BCC for {label.toLowerCase()}
        {count > 0 && <span className="ml-1 font-normal text-neutral-600">({count})</span>}
      </summary>
      <p className="mt-1 text-xs text-neutral-600">
        Only this step. They are added to the CC and BCC set in Options, which go with every step.
      </p>
      {locked ? (
        <p className="mt-2 text-xs text-neutral-600">
          {count
            ? [...cc.map((item) => `CC ${item}`), ...bcc.map((item) => `BCC ${item}`)].join(', ')
            : 'None.'}
        </p>
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <TagInput
            label={`CC for ${label}`}
            email
            max={10}
            value={cc}
            onChange={(next) => onChange({ ...step, cc: next })}
          />
          <TagInput
            label={`BCC for ${label}`}
            email
            max={10}
            value={bcc}
            onChange={(next) => onChange({ ...step, bcc: next })}
          />
        </div>
      )}
    </details>
  );
}

function ContentScore({ subject, body }: { subject: string; body: string }) {
  const { score, checks } = checkContent(subject, body);
  const tone =
    score >= 80 ? 'text-success-600' : score >= 50 ? 'text-warning-600' : 'text-error-600';
  return (
    <Popover
      className="w-72"
      trigger={
        <Button size="sm" variant="soft">
          Content Score <b className={cn('tabular-nums', tone)}>{score}</b>
        </Button>
      }
    >
      <p className="mb-3 text-xs text-neutral-600">
        100 minus the points of each writing rule that fails. It does not predict delivery.
      </p>
      <ul className="space-y-2 text-sm">
        {[...checks]
          .sort((a, b) => Number(a.ok) - Number(b.ok))
          .map((check) => (
            <li key={check.label} className="flex gap-2">
              <span
                className={cn(
                  'w-8 shrink-0 text-right tabular-nums',
                  check.ok ? 'text-success-600' : 'text-warning-600',
                )}
              >
                {check.ok ? '✓' : `−${check.points}`}
              </span>
              <span>
                {check.label}
                {!check.ok && <span className="block text-xs text-neutral-600">{check.tip}</span>}
              </span>
            </li>
          ))}
      </ul>
    </Popover>
  );
}

function Preview({
  campaignId,
  variant,
  onClose,
}: {
  campaignId: string;
  variant: Variant | null;
  onClose: () => void;
}) {
  const leads =
    useApi<Paged<CampaignLead>>(variant ? `/campaigns/${campaignId}/leads` : null, {
      page: 1,
      limit: 20,
    }).data?.items.map((row) => row.lead) ?? [];
  const [index, setIndex] = useState(0);
  const [turn, setTurn] = useState(0);
  const lead = leads[index] ?? SAMPLE;
  return (
    <Modal
      open={variant !== null}
      onClose={onClose}
      title="Preview"
      description={leads.length ? 'The email as this lead gets it.' : 'Shown with a sample person.'}
      className="max-w-2xl"
    >
      {variant && (
        <>
          {leads.length > 0 && (
            <NativeSelect
              aria-label="Lead"
              className="mb-4"
              value={index}
              onChange={(event) => setIndex(Number(event.target.value))}
            >
              {leads.map((item, position) => (
                <option key={item.id} value={position}>
                  {item.email}
                </option>
              ))}
            </NativeSelect>
          )}
          <p className="mb-3 border-b border-line/50 pb-3 font-semibold">
            {preview(spin(variant.subject, turn), lead) || '(subject of step 1)'}
          </p>
          {/* An empty sandbox: the user's HTML cannot run scripts or reach this page. */}
          <iframe
            title="Email preview"
            sandbox=""
            className="h-80 w-full rounded-lg bg-white"
            srcDoc={`<body style="font:14px/1.5 sans-serif;margin:16px">${preview(spin(variant.body, turn), lead, true)}</body>`}
          />
          {hasChoices(`${variant.subject} ${variant.body}`) && (
            <div className="mt-3 flex items-center justify-between gap-3 text-xs text-neutral-600">
              Each lead gets one of the wordings.
              <Button size="sm" variant="soft" onClick={() => setTurn((value) => value + 1)}>
                Show Another Wording
              </Button>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/** A second wording of the selected variant, written by AI and added as a new variant. */
function AiVariantButton({
  step,
  variant,
  number,
  language,
  onVariant,
}: {
  step: DraftStep;
  variant: Variant;
  number: number;
  language: string;
  onVariant: (variant: Variant) => void;
}) {
  const write = useAction(
    () =>
      send<{ subject: string; body: string }>('POST', '/ai/variant', {
        subject: variant.subject,
        body: variant.body,
        step: number,
        language,
      }),
    { onSuccess: (draft) => onVariant({ ...draft, enabled: true }), success: 'AI variant added.' },
  );
  return (
    <IconButton
      label="Add an AI variant"
      className="size-8"
      disabled={step.variants.length >= MAX_VARIANTS || !plainText(variant.body) || write.isPending}
      onClick={() => write.mutate()}
    >
      <WandSparkles size={15} />
    </IconButton>
  );
}

export function SequenceStep({
  campaignId,
  steps,
  onChange,
  stats,
  locked,
}: {
  campaignId: string;
  steps: DraftStep[];
  onChange: (steps: DraftStep[]) => void;
  stats: VariantStats[];
  locked: boolean;
}) {
  const ai = useApi<AiState>('/ai').data;
  const aiEnabled = ai?.enabled ?? false;
  const languages = ai?.languages ?? ['English'];
  const [language, setLanguage] = useState('English');
  const [at, setAt] = useState({ key: steps[0]?.key ?? '', variant: 0 });
  const [writing, setWriting] = useState(false);
  const [shown, setShown] = useState<Variant | null>(null);
  const found = steps.findIndex((step) => step.key === at.key);
  const stepIndex = Math.max(0, found);
  const step = steps[stepIndex];
  const variantIndex = Math.min(at.variant, (step?.variants.length ?? 1) - 1);
  const variant = step?.variants[variantIndex];
  const main = steps.filter((item) => branchOf(item) === 'A');
  const branch = steps.filter((item) => branchOf(item) === 'B');
  const labelOf = (item: DraftStep) =>
    branchOf(item) === 'B'
      ? `Branch B step ${branch.indexOf(item) + 1}`
      : `Step ${main.indexOf(item) + 1}`;

  const start = (next: DraftStep[]) => {
    onChange(next);
    setAt({ key: next[0]!.key, variant: 0 });
  };
  const replace = (next: DraftStep) =>
    onChange(steps.map((item) => (item.key === next.key ? next : item)));
  const edit = (change: Partial<Variant>) =>
    step &&
    replace({
      ...step,
      variants: step.variants.map((item, index) =>
        index === variantIndex ? { ...item, ...change } : item,
      ),
    });
  const takeDraft = (draft: { subject: string; body: string }) => {
    if (variant) edit(draft);
    else start([{ ...blankStep(0), variants: [{ ...draft, enabled: true }] }]);
  };
  const addStep = (path: 'A' | 'B') => {
    const next = blankStep(3, path);
    onChange(path === 'A' ? [...main, next, ...branch] : [...steps, next]);
    setAt({ key: next.key, variant: 0 });
  };
  const writer = (
    <AiWriter
      open={writing}
      onClose={() => setWriting(false)}
      step={stepIndex + 1}
      languages={languages}
      language={language}
      onLanguage={setLanguage}
      onDraft={takeDraft}
    />
  );

  if (!step || !variant) {
    return (
      <>
        <StartingPoint aiEnabled={aiEnabled} onAi={() => setWriting(true)} onStart={start} />
        {writer}
      </>
    );
  }
  const card = (item: DraftStep, index: number) => {
    const inB = branchOf(item) === 'B';
    return (
      <StepCard
        key={item.key}
        step={item}
        index={index}
        label={labelOf(item)}
        first={item === main[0]}
        selected={item === step}
        variant={variantIndex}
        stats={stats}
        locked={locked}
        onSelect={(position) => setAt({ key: item.key, variant: position })}
        onChange={replace}
        onRemove={
          steps.length > 1 && !(item === main[0] && main.length === 1)
            ? () => onChange(steps.filter((other) => other.key !== item.key))
            : undefined
        }
        // The main path keeps at least one step, so the sequence always has a first email.
        onMove={
          inB || main.length > 1
            ? () => onChange(moveStep(steps, item.key, inB ? 'A' : 'B'))
            : undefined
        }
        onCopy={() => onChange(copyStep(steps, item.key, inB ? 'A' : 'B'))}
      />
    );
  };
  const ruleStep = main.find((item) => item.branchOn);
  return (
    <div className="grid gap-5 lg:grid-cols-[17rem_1fr]">
      <div>
        <DragDropProvider
          onDragEnd={({ operation, canceled }) => {
            const { source } = operation;
            if (!canceled && isSortable(source)) {
              onChange(moveWithin(steps, 'A', source.initialIndex, source.index));
            }
          }}
        >
          <ol>{main.map(card)}</ol>
        </DragDropProvider>
        {!locked && steps.length < MAX_STEPS && (
          <Button variant="panel" className="mt-4 w-full" onClick={() => addStep('A')}>
            <Plus size={15} aria-hidden /> Add Step
          </Button>
        )}
        {(branch.length > 0 || ruleStep) && (
          <section className="mt-6 rounded-2xl border border-dashed border-primary-500/60 p-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <GitBranch size={14} aria-hidden /> Branch B
            </h3>
            <p className="mb-2 mt-1 text-xs text-neutral-600">
              {ruleStep
                ? 'Leads who meet a rule on the main path get these steps instead of the rest of it.'
                : 'Set a rule on a main-path step, or these steps never go out.'}
            </p>
            <DragDropProvider
              onDragEnd={({ operation, canceled }) => {
                const { source } = operation;
                if (!canceled && isSortable(source)) {
                  onChange(moveWithin(steps, 'B', source.initialIndex, source.index));
                }
              }}
            >
              <ol>{branch.map(card)}</ol>
            </DragDropProvider>
            {!locked && steps.length < MAX_STEPS && (
              <div className="mt-3 grid gap-2">
                <Button variant="panel" onClick={() => addStep('B')}>
                  <Plus size={15} aria-hidden /> Add Branch Step
                </Button>
                {ruleStep && branch.length === 0 && main.at(-1) !== ruleStep && (
                  <Button
                    variant="soft"
                    onClick={() => onChange(copyRestToBranch(steps, ruleStep.key))}
                  >
                    <Copy size={14} aria-hidden /> Copy the Main Steps After {labelOf(ruleStep)}
                  </Button>
                )}
              </div>
            )}
          </section>
        )}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${step.key}:${variantIndex}`}
          initial={{ opacity: 0, x: 8 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          <Card className="flex min-h-[32rem] flex-col p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Input
                aria-label="Subject"
                className="min-w-48 flex-1"
                maxLength={998}
                disabled={locked}
                placeholder={stepIndex ? 'Empty: reply in the same conversation' : 'Subject'}
                value={variant.subject}
                onChange={(event) => edit({ subject: event.target.value.replace(/[\r\n]+/g, ' ') })}
              />
              <IconButton label="Preview" onClick={() => setShown(variant)}>
                <Eye size={16} />
              </IconButton>
              {step.variants.length > 1 && (
                <>
                  <Switch
                    label="Use this variant"
                    checked={variant.enabled}
                    disabled={
                      locked ||
                      (variant.enabled && step.variants.filter((item) => item.enabled).length === 1)
                    }
                    onChange={(enabled) => edit({ enabled })}
                  />
                  <IconButton
                    label="Delete variant"
                    disabled={locked}
                    onClick={() => {
                      const variants = step.variants.filter((_, index) => index !== variantIndex);
                      const usable = variants.some((item) => item.enabled)
                        ? variants
                        : variants.map((item, index) =>
                            index ? item : { ...item, enabled: true },
                          );
                      replace({ ...step, variants: usable });
                      setAt({ key: step.key, variant: 0 });
                    }}
                  >
                    <Trash2 size={15} />
                  </IconButton>
                </>
              )}
            </div>
            <MailEditor
              className="flex-1"
              value={variant.body}
              editable={!locked}
              onChange={(body) => edit({ body })}
              onTemplate={(template) =>
                edit({ body: template.body, subject: variant.subject || template.subject })
              }
              corner={
                <ContentScore
                  subject={variant.subject || steps[0]!.variants[0]!.subject}
                  body={variant.body}
                />
              }
              toolbarStart={
                aiEnabled &&
                !locked && (
                  <>
                    <IconButton
                      label="Write with AI"
                      className="size-8"
                      onClick={() => setWriting(true)}
                    >
                      <Sparkles size={15} />
                    </IconButton>
                    <AiVariantButton
                      step={step}
                      variant={variant}
                      number={stepIndex + 1}
                      language={language}
                      onVariant={(added) => {
                        replace({ ...step, variants: [...step.variants, added] });
                        setAt({ key: step.key, variant: step.variants.length });
                      }}
                    />
                    <NativeSelect
                      aria-label="AI language"
                      className="h-8 w-32 text-xs"
                      value={language}
                      onChange={(event) => setLanguage(event.target.value)}
                    >
                      {languages.map((name) => (
                        <option key={name}>{name}</option>
                      ))}
                    </NativeSelect>
                  </>
                )
              }
            />
            <StepFiles
              files={variant.attachments ?? []}
              locked={locked}
              onChange={(attachments) => edit({ attachments })}
            />
            <StepCopies step={step} label={labelOf(step)} locked={locked} onChange={replace} />
            <p className="mt-2 text-xs text-neutral-500">
              Fallback for an empty value: <code>{'{{firstName|there}}'}</code>. Different wordings:{' '}
              <code>{'{Hi|Hello}'}</code>. Only when a value is there:{' '}
              <code>{'{% if company %}…{% else %}…{% endif %}'}</code>
              {/\[[^\]]+\]/.test(`${variant.subject} ${plainText(variant.body)}`) && (
                <span className="ml-2 text-warning-600">
                  Replace the words in [brackets] before you launch.
                </span>
              )}
            </p>
          </Card>
        </motion.div>
      </AnimatePresence>
      <Preview campaignId={campaignId} variant={shown} onClose={() => setShown(null)} />
      {writer}
    </div>
  );
}
