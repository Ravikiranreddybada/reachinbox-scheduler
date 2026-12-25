'use client';
import { ChevronLeft, ChevronRight, MessageSquare, Plus, Trophy, X } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import type { DealBoard, DealRow, DealStatus, List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Modal } from '../ui/overlay';
import { Badge, Button, Field, IconButton, Input, NativeSelect, Textarea } from '../ui/primitives';

interface Owner {
  id: string;
  name: string;
  email: string;
}

const money = (value: number) => value.toLocaleString();

function DealDialog({
  deal,
  stages,
  owners,
  onClose,
}: {
  deal: DealRow | 'new';
  stages: string[];
  owners: Owner[];
  onClose: () => void;
}) {
  const start = deal === 'new' ? null : deal;
  const [values, setValues] = useState({
    name: start?.name ?? '',
    stage: start?.stage ?? stages[0]!,
    value: String(start?.value ?? ''),
    ownerId: start?.ownerId ?? '',
    notes: start?.notes ?? '',
  });
  const body = {
    name: values.name.trim(),
    stage: values.stage,
    ...(values.value.trim() ? { value: Math.max(0, Math.round(Number(values.value) || 0)) } : {}),
    ownerId: values.ownerId || null,
    notes: values.notes,
  };
  const save = useAction(
    () => (start ? send('PATCH', `/deals/${start.id}`, body) : send('POST', '/deals', body)),
    { success: 'Deal saved.', onSuccess: onClose },
  );
  const remove = useAction(() => send('DELETE', `/deals/${start?.id}`), {
    success: 'Deal deleted.',
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={start ? start.name : 'New Deal'}
      footer={
        <>
          {start && (
            <Button
              variant="ghost"
              className="mr-auto"
              busy={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button busy={save.isPending} disabled={!body.name} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input
            maxLength={200}
            value={values.name}
            onChange={(event) => setValues({ ...values, name: event.target.value })}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Stage">
            <NativeSelect
              value={values.stage}
              onChange={(event) => setValues({ ...values, stage: event.target.value })}
            >
              {stages.map((stage) => (
                <option key={stage}>{stage}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Value" hint={start ? undefined : 'Empty uses your opportunity value.'}>
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              value={values.value}
              onChange={(event) => setValues({ ...values, value: event.target.value })}
            />
          </Field>
        </div>
        <Field label="Owner">
          <NativeSelect
            value={values.ownerId}
            onChange={(event) => setValues({ ...values, ownerId: event.target.value })}
          >
            <option value="">Nobody</option>
            {owners.map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.name || owner.email}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Notes">
          <Textarea
            rows={5}
            maxLength={20_000}
            value={values.notes}
            onChange={(event) => setValues({ ...values, notes: event.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}

function DealCard({
  deal,
  stages,
  owners,
  onOpen,
}: {
  deal: DealRow;
  stages: string[];
  owners: Owner[];
  onOpen: () => void;
}) {
  const change = useAction((body: { stage?: string; status?: DealStatus }) =>
    send('PATCH', `/deals/${deal.id}`, body),
  );
  const index = stages.indexOf(deal.stage);
  const owner = owners.find((item) => item.id === deal.ownerId);
  const open = deal.status === 'OPEN';
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-line/60 bg-card p-3 text-sm"
    >
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <b className="block truncate font-semibold">{deal.name}</b>
        <span className="mt-0.5 block text-xs text-neutral-600 tabular-nums">
          {money(deal.value)}
          {owner ? ` · ${owner.name || owner.email}` : ''}
        </span>
      </button>
      <div className="mt-2 flex items-center gap-1">
        {deal.thread && (
          <Link
            href={`/onebox?thread=${deal.thread.id}`}
            aria-label="Open the conversation"
            className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200 hover:text-ink"
          >
            <MessageSquare size={13} />
          </Link>
        )}
        <span className="ml-auto" />
        {open ? (
          <>
            <IconButton
              label="Move to the stage before"
              className="size-7"
              disabled={index <= 0}
              onClick={() => change.mutate({ stage: stages[index - 1] })}
            >
              <ChevronLeft size={14} />
            </IconButton>
            <IconButton
              label="Move to the next stage"
              className="size-7"
              disabled={index < 0 || index >= stages.length - 1}
              onClick={() => change.mutate({ stage: stages[index + 1] })}
            >
              <ChevronRight size={14} />
            </IconButton>
            <IconButton
              label="Mark as won"
              className="size-7"
              onClick={() => change.mutate({ status: 'WON' })}
            >
              <Trophy size={13} />
            </IconButton>
            <IconButton
              label="Mark as lost"
              className="size-7"
              onClick={() => change.mutate({ status: 'LOST' })}
            >
              <X size={13} />
            </IconButton>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => change.mutate({ status: 'OPEN' })}>
            Reopen
          </Button>
        )}
      </div>
    </motion.li>
  );
}

function Column({
  title,
  deals,
  tone = 'neutral',
  children,
}: {
  title: string;
  deals: DealRow[];
  tone?: 'neutral' | 'success' | 'error';
  children: ReactNode;
}) {
  const total = deals.reduce((sum, deal) => sum + deal.value, 0);
  return (
    <section className="flex w-64 shrink-0 flex-col rounded-xl bg-panel p-2.5">
      <header className="mb-2 flex items-center gap-2 px-1">
        <h2 className="truncate text-sm font-semibold">{title}</h2>
        <Badge tone={tone}>{deals.length}</Badge>
        <span className="ml-auto text-xs text-neutral-600 tabular-nums">{money(total)}</span>
      </header>
      <ul className="flex min-h-16 flex-col gap-2">{children}</ul>
    </section>
  );
}

/** The mini pipeline (#33). Tags in the Onebox open and move deals; won and lost are yours. */
export function PipelineScreen() {
  const board = useApi<DealBoard>('/deals');
  const owners = useApi<List<Owner>>('/deals/owners').data?.items ?? [];
  const [open, setOpen] = useState<DealRow | 'new' | null>(null);
  return (
    <Page
      title="Pipeline"
      help={[
        'A tag in the Onebox opens a deal, or moves it forward. Choose which tags in Settings › Onebox.',
        'Won and lost are set by you. A tag never reopens or moves back a deal.',
        'Values are the numbers you enter, or your opportunity value.',
      ]}
    >
      <Load query={board}>
        {({ stages, items }) => {
          const card = (deal: DealRow) => (
            <DealCard
              key={deal.id}
              deal={deal}
              stages={stages}
              owners={owners}
              onOpen={() => setOpen(deal)}
            />
          );
          const openDeals = items.filter((deal) => deal.status === 'OPEN');
          const orphans = openDeals.filter((deal) => !stages.includes(deal.stage));
          const won = items.filter((deal) => deal.status === 'WON');
          const lost = items.filter((deal) => deal.status === 'LOST');
          return (
            <>
              <div className="mb-4 flex items-center gap-3">
                <p className="text-sm text-neutral-600">
                  {openDeals.length} open · {won.length} won · {lost.length} lost
                </p>
                <Button className="ml-auto" onClick={() => setOpen('new')}>
                  <Plus size={15} aria-hidden /> New Deal
                </Button>
              </div>
              {items.length ? (
                <div className="flex gap-3 overflow-x-auto pb-4">
                  {stages.map((stage) => {
                    const deals = openDeals.filter((deal) => deal.stage === stage);
                    return (
                      <Column key={stage} title={stage} deals={deals}>
                        {deals.map(card)}
                      </Column>
                    );
                  })}
                  {/* A deal whose stage was removed from the settings still shows. */}
                  {orphans.length > 0 && (
                    <Column title="Other stages" deals={orphans}>
                      {orphans.map(card)}
                    </Column>
                  )}
                  <Column title="Won" deals={won} tone="success">
                    {won.map(card)}
                  </Column>
                  <Column title="Lost" deals={lost} tone="error">
                    {lost.map(card)}
                  </Column>
                </div>
              ) : (
                <Empty
                  title="No Deals Yet"
                  text="Tag a reply as Interested in the Onebox, or add a deal yourself."
                />
              )}
              {open && (
                <DealDialog
                  deal={open}
                  stages={stages}
                  owners={owners}
                  onClose={() => setOpen(null)}
                />
              )}
            </>
          );
        }}
      </Load>
    </Page>
  );
}
