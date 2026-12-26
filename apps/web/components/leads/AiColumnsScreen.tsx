'use client';
import { Check, ExternalLink, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AiColumn, LeadList, List, Paged } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import type { AiState } from '../campaign/SequenceStep';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Confirm, Menu, Modal } from '../ui/overlay';
import {
  Badge,
  Button,
  Card,
  Field,
  IconButton,
  Input,
  PillTabs,
  Switch,
  Textarea,
} from '../ui/primitives';

type Status = 'DRAFT' | 'APPROVED' | 'REJECTED' | 'FAILED' | 'PENDING';
interface Value {
  id: string;
  value: string;
  source: string;
  status: Status;
  error: string;
  lead: { id: string; email: string; firstName: string; lastName: string; company: string };
}
interface Columns {
  items: AiColumn[];
  preset: { name: string; prompt: string; useResearch: boolean };
  maxLeads: number;
}
const WRITING_POLL_MS = 3_000;
const TABS: Array<{ value: Status; label: string }> = [
  { value: 'DRAFT', label: 'To review' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'PENDING', label: 'Writing' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'REJECTED', label: 'Rejected' },
];

function ColumnForm({
  open,
  onClose,
  preset,
}: {
  open: boolean;
  onClose: () => void;
  preset: Columns['preset'];
}) {
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [useResearch, setUseResearch] = useState(true);
  const create = useAction(() => send('POST', '/ai-columns', { name, prompt, useResearch }), {
    success: 'AI column added. Click Fill to start it.',
    onSuccess: () => {
      setName('');
      setPrompt('');
      onClose();
    },
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New AI column"
      description="Gemini writes one value per lead from your prompt. Each value is a draft until you approve it."
      footer={
        <Button
          busy={create.isPending}
          disabled={name.length < 2 || prompt.trim().length < 10}
          onClick={() => create.mutate()}
        >
          Add Column
        </Button>
      }
    >
      <div className="space-y-4">
        <Button
          variant="soft"
          size="sm"
          onClick={() => {
            setName(preset.name);
            setPrompt(preset.prompt);
            setUseResearch(preset.useResearch);
          }}
        >
          <Sparkles size={14} aria-hidden /> Use “first line from the website”
        </Button>
        <Field
          label="Name"
          hint={
            <>
              Becomes the variable <code>{`{{${name || 'name'}}}`}</code>
            </>
          }
        >
          <Input
            value={name}
            maxLength={40}
            placeholder="first_line"
            onChange={(event) =>
              setName(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))
            }
          />
        </Field>
        <Field label="Prompt" hint="What to write for each lead. 10 characters or more.">
          <Textarea
            value={prompt}
            maxLength={2000}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </Field>
        <Switch
          label="Read the lead's website first"
          checked={useResearch}
          onChange={setUseResearch}
        />
      </div>
    </Modal>
  );
}

function Review({ column }: { column: AiColumn }) {
  const [tab, setTab] = useState<Status>('DRAFT');
  const [page, setPage] = useState(1);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const query = useApi<Paged<Value>>(`/ai-columns/${column.id}/values`, {
    status: tab,
    page,
    limit: 50,
  });
  const { refetch } = query;
  const pending = column.counts.PENDING ?? 0;
  // Values arrive in the background, so the open list follows the counts.
  useEffect(() => void refetch(), [pending, refetch]);
  const review = useAction(
    ({ ids, action }: { ids: string[]; action: 'approve' | 'reject' }) =>
      send<{ count: number }>('POST', '/ai-columns/values/review', { ids, action }),
    {
      success: ({ count }, { action }) =>
        action === 'approve'
          ? `${count} approved. They are in the leads as {{${column.name}}}.`
          : `${count} rejected.`,
    },
  );
  const save = useAction(
    ({ id, value }: { id: string; value: string }) =>
      send('PATCH', `/ai-columns/values/${id}`, { value }),
    { success: 'Draft changed.' },
  );
  return (
    <>
      <PillTabs
        label="Status"
        className="mb-3 w-fit"
        value={tab}
        onChange={(value) => {
          setTab(value);
          setPage(1);
        }}
        items={TABS.map((item) => ({
          ...item,
          label: `${item.label}${column.counts[item.value] ? ` ${column.counts[item.value]}` : ''}`,
        }))}
      />
      <Load query={query}>
        {(data) =>
          data.items.length ? (
            <>
              {tab === 'DRAFT' && (
                <div className="mb-2 flex justify-end">
                  <Button
                    size="sm"
                    busy={review.isPending}
                    onClick={() =>
                      review.mutate({ ids: data.items.map((row) => row.id), action: 'approve' })
                    }
                  >
                    <Check size={14} aria-hidden /> Approve All {data.items.length} on This Page
                  </Button>
                </div>
              )}
              <ul className="divide-y divide-line/50">
                {data.items.map((row) => {
                  const edited = edits[row.id];
                  const name =
                    `${row.lead.firstName} ${row.lead.lastName}`.trim() || row.lead.email;
                  return (
                    <li key={row.id} className="grid gap-2 py-3 md:grid-cols-[14rem_1fr_auto]">
                      <span className="min-w-0 text-sm">
                        <b className="block truncate font-semibold">{name}</b>
                        <span className="block truncate text-xs text-neutral-500">
                          {row.lead.company || row.lead.email}
                        </span>
                      </span>
                      <span className="min-w-0">
                        {row.status === 'FAILED' || row.status === 'PENDING' ? (
                          <span className="text-sm text-neutral-600">
                            {row.status === 'PENDING' ? 'Writing…' : row.error}
                          </span>
                        ) : (
                          <Textarea
                            aria-label={`Value for ${row.lead.email}`}
                            className="min-h-16 text-sm"
                            value={edited ?? row.value}
                            disabled={row.status === 'APPROVED'}
                            onChange={(event) =>
                              setEdits({ ...edits, [row.id]: event.target.value })
                            }
                          />
                        )}
                        {row.source && (
                          <a
                            href={row.source}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 text-xs text-primary-600"
                          >
                            <ExternalLink size={12} aria-hidden /> Source: {row.source}
                          </a>
                        )}
                      </span>
                      <span className="flex items-start gap-1">
                        {edited !== undefined && edited !== row.value && (
                          <Button
                            size="sm"
                            variant="soft"
                            onClick={() => save.mutate({ id: row.id, value: edited })}
                          >
                            Save
                          </Button>
                        )}
                        {(row.status === 'DRAFT' || row.status === 'REJECTED') && (
                          <IconButton
                            label={`Approve value for ${row.lead.email}`}
                            onClick={() => review.mutate({ ids: [row.id], action: 'approve' })}
                          >
                            <Check size={15} />
                          </IconButton>
                        )}
                        {(row.status === 'DRAFT' || row.status === 'APPROVED') && (
                          <IconButton
                            label={`Reject value for ${row.lead.email}`}
                            onClick={() => review.mutate({ ids: [row.id], action: 'reject' })}
                          >
                            <X size={15} />
                          </IconButton>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {data.total > data.limit && (
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={page === 1}
                    onClick={() => setPage(page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={page * data.limit >= data.total}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          ) : (
            <Empty title="Nothing here" text="Click Fill to let AI write a value for each lead." />
          )
        }
      </Load>
    </>
  );
}

/** Starts the column for all leads or one list. Leads that have a value already are left alone. */
function Fill({ column, disabled }: { column: AiColumn; disabled: boolean }) {
  const lists = useApi<List<LeadList>>('/lead-lists').data?.items ?? [];
  const fill = useAction(
    (listId?: string) =>
      send<{ queued: number; left: number }>('POST', `/ai-columns/${column.id}/fill`, { listId }),
    {
      success: ({ queued, left }) =>
        !queued
          ? 'Every one of these leads has a value already.'
          : `AI writes ${queued} ${queued === 1 ? 'value' : 'values'} now.${left ? ` ${left} more ${left === 1 ? 'lead waits' : 'leads wait'}: fill again after this.` : ''}`,
    },
  );
  return (
    <Menu
      trigger={
        <Button size="sm" busy={fill.isPending} disabled={disabled}>
          <Sparkles size={14} aria-hidden /> Fill
        </Button>
      }
      items={[
        { label: 'All leads', onSelect: () => fill.mutate(undefined) },
        ...lists.map((list) => ({
          label: `${list.name} (${list.leads})`,
          onSelect: () => fill.mutate(list.id),
        })),
      ]}
    />
  );
}

export function AiColumnsScreen() {
  const query = useApi<Columns>('/ai-columns', undefined, (data) =>
    data?.items.some((column) => column.counts.PENDING) ? WRITING_POLL_MS : false,
  );
  const ai = useApi<AiState>('/ai').data;
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<AiColumn | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/ai-columns/${id}`), {
    success: 'Column deleted. Approved values stay in the leads.',
    onSuccess: () => setDeleting(null),
  });
  return (
    <Page
      title="AI Columns"
      help={[
        'Write a prompt, for example a first line from the lead’s website.',
        'Click Fill, and choose all leads or one list.',
        'Approve each draft. Only approved values reach the lead as a {{variable}}.',
      ]}
    >
      {ai && !ai.enabled && (
        <Card className="mb-4 p-4 text-sm text-neutral-700">
          AI is off for this workspace. Add a Gemini key in Settings › Integrations. Website
          research still works without it: the summary is then the page’s own description.
        </Card>
      )}
      <Load query={query}>
        {(data) => (
          <>
            <div className="mb-4 flex justify-end">
              <Button onClick={() => setCreating(true)}>
                <Plus size={16} aria-hidden /> New AI Column
              </Button>
            </div>
            {!data.items.length && (
              <Empty
                title="No AI column yet"
                text="Start with the first-line column: one opening line per lead, with the page it is based on."
              />
            )}
            <div className="space-y-3">
              {data.items.map((column) => (
                <Card key={column.id} className="p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="font-semibold">{`{{${column.name}}}`}</code>
                    {column.useResearch && <Badge>Reads website</Badge>}
                    {column.counts.DRAFT ? (
                      <Badge tone="warning">{column.counts.DRAFT} to review</Badge>
                    ) : null}
                    {column.counts.PENDING ? (
                      <Badge tone="primary">Writing {column.counts.PENDING}…</Badge>
                    ) : null}
                    <span className="ml-auto flex gap-1">
                      <Fill column={column} disabled={!ai?.enabled} />
                      <Button
                        size="sm"
                        variant="soft"
                        onClick={() => setOpenId(openId === column.id ? null : column.id)}
                      >
                        {openId === column.id ? 'Close' : 'Review'}
                      </Button>
                      <IconButton
                        label={`Delete ${column.name}`}
                        onClick={() => setDeleting(column)}
                      >
                        <Trash2 size={14} />
                      </IconButton>
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-neutral-600">{column.prompt}</p>
                  {openId === column.id && (
                    <div className="mt-4 border-t border-line/50 pt-4">
                      <Review column={column} />
                    </div>
                  )}
                </Card>
              ))}
            </div>
            <p className="mt-4 text-xs text-neutral-500">
              Up to {data.maxLeads.toLocaleString()} leads at a time.
            </p>
            <ColumnForm open={creating} onClose={() => setCreating(false)} preset={data.preset} />
          </>
        )}
      </Load>
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete ${deleting?.name ?? ''}?`}
        message="Drafts are deleted. Values you approved stay in the leads."
        action="Delete"
      />
    </Page>
  );
}
