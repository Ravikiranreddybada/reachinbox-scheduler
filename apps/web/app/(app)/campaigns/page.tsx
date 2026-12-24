'use client';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { Archive, ArrowUpDown, Columns3, Ellipsis, Plus, Trophy } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Bar, Frame, Tile, Wire } from '@/components/art';
import { NewCampaign } from '@/components/campaign/NewCampaign';
import { percent, progressOf, StatusBadge } from '@/components/campaign/status';
import { Page } from '@/components/shell/Page';
import { Empty, ErrorState, Intro, SkeletonRows } from '@/components/ui/feedback';
import { Confirm, Menu, Modal, Picker } from '@/components/ui/overlay';
import {
  Badge,
  Button,
  Checkbox,
  IconButton,
  PillTabs,
  SearchInput,
} from '@/components/ui/primitives';
import { request } from '@/lib/api';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/dates';
import type { Campaign, List, Workspace } from '@/lib/models';
import { send, useAction, useApi, withParams } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';

const TABS = [
  { value: '', label: 'All' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'PAUSED', label: 'Paused' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'COMPLETED', label: 'Completed' },
] as const;
const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name' },
] as const;
const COLUMNS = ['Progress', 'Leads', 'Replies', 'Sent', 'Bounced', 'Opportunities'] as const;
type Column = (typeof COLUMNS)[number];
type Change = 'pause' | 'resume' | 'launch' | 'duplicate' | 'archive' | 'restore' | 'delete';
/** Changes the server can make to many campaigns at once. */
type BulkChange = Extract<Change, 'pause' | 'resume' | 'archive' | 'restore' | 'delete'>;
const BULK: readonly Change[] = ['pause', 'resume', 'archive', 'restore', 'delete'];
interface BulkResult {
  done: number;
  failed: number;
  results: Array<{ id: string; ok: boolean; error?: string }>;
}

function runChange(kind: Change, id: string) {
  if (kind === 'delete') return send('DELETE', `/campaigns/${id}`);
  if (kind === 'archive' || kind === 'restore') {
    return send('PATCH', `/campaigns/${id}`, { archived: kind === 'archive' });
  }
  return send('POST', `/campaigns/${id}/${kind}`);
}
const DONE: Record<Change, string> = {
  pause: 'Campaign paused.',
  resume: 'Campaign resumed.',
  launch: 'Campaign launched.',
  duplicate: 'Campaign copied.',
  archive: 'Campaign archived.',
  restore: 'Campaign restored.',
  delete: 'Campaign deleted.',
};

function Cell({ column, campaign }: { column: Column; campaign: Campaign }) {
  const { stats } = campaign;
  if (column === 'Progress') {
    const value = progressOf(campaign);
    return (
      <div className="w-36">
        <div className="mb-1.5 flex items-center justify-between text-xs text-neutral-600">
          {value}% <StatusBadge status={campaign.status} />
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-neutral-200">
          <motion.div
            className="h-full rounded-full bg-primary-500"
            initial={{ width: 0 }}
            animate={{ width: `${value}%` }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        </div>
      </div>
    );
  }
  if (column === 'Leads') return stats.leads.toLocaleString();
  if (column === 'Sent') return stats.sent.toLocaleString();
  if (column === 'Bounced') return stats.bounced.toLocaleString();
  if (column === 'Opportunities') return stats.opportunities.toLocaleString();
  return (
    <>
      {stats.replied.toLocaleString()}{' '}
      <span className="text-neutral-500">{percent(stats.replied, stats.contacted)}</span>
    </>
  );
}

function Row({
  campaign,
  columns,
  selected,
  onSelect,
  onChange,
  onMove,
}: {
  campaign: Campaign;
  columns: Column[];
  selected: boolean;
  onSelect: (value: boolean) => void;
  onChange: (kind: Change) => void;
  onMove?: () => void;
}) {
  const { status, kind, archivedAt } = campaign;
  return (
    <tr
      className={cn(
        'group border-b border-line/50 transition-colors hover:bg-panel',
        selected && 'bg-panel',
      )}
    >
      <td className="hidden w-10 min-w-10 py-4 pl-3 md:table-cell">
        <Checkbox label={`Select ${campaign.name}`} checked={selected} onChange={onSelect} />
      </td>
      <td className="w-full max-w-0 py-4 pr-4 pl-1 md:w-auto md:max-w-72 md:pl-0">
        <Link
          href={`/campaign/${campaign.id}`}
          className="block truncate font-semibold hover:text-primary-600"
        >
          {campaign.name}
        </Link>
        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
          {ago(campaign.createdAt)}
          {kind === 'QUICK' && <Badge>Quick send</Badge>}
          {campaign.tags.map((tag) => (
            <Badge key={tag} tone="primary">
              {tag}
            </Badge>
          ))}
        </span>
        {campaign.pausedReason && (
          <span className="mt-1 block text-xs text-warning-600">{campaign.pausedReason}</span>
        )}
      </td>
      {columns.map((column) => (
        <td key={column} className="hidden py-4 pr-6 whitespace-nowrap tabular-nums md:table-cell">
          <Cell column={column} campaign={campaign} />
        </td>
      ))}
      <td className="w-12 py-4 pr-2 text-right md:text-left">
        <span className="mb-1 block md:hidden">
          <StatusBadge status={status} />
        </span>
        <Menu
          trigger={
            <IconButton label={`Actions for ${campaign.name}`} className="ml-auto md:ml-0">
              <Ellipsis size={16} />
            </IconButton>
          }
          items={[
            status === 'ACTIVE' && { label: 'Pause', onSelect: () => onChange('pause') },
            status === 'PAUSED' && { label: 'Resume', onSelect: () => onChange('resume') },
            kind === 'SEQUENCE' && { label: 'Duplicate', onSelect: () => onChange('duplicate') },
            onMove &&
              kind === 'SEQUENCE' &&
              !campaign.launchedAt && { label: 'Move to workspace', onSelect: onMove },
            archivedAt
              ? { label: 'Restore', onSelect: () => onChange('restore') }
              : {
                  label: 'Archive',
                  disabled: status === 'ACTIVE',
                  onSelect: () => onChange('archive'),
                },
            {
              label: 'Delete',
              danger: true,
              disabled: status === 'ACTIVE',
              onSelect: () => onChange('delete'),
            },
          ]}
        />
      </td>
    </tr>
  );
}

const Art = () => (
  <Frame>
    <div className="flex w-full items-center gap-2">
      <Tile className="w-28 space-y-2">
        <b className="block">Leads</b>
        <Bar />
        <Bar className="w-2/3" />
      </Tile>
      <Wire />
      <Tile className="w-28 space-y-2">
        <b className="block">Email 1</b>
        <Bar className="bg-primary-500" />
        <Bar className="w-3/4" />
      </Tile>
      <Wire />
      <Tile className="w-28 animate-float space-y-2">
        <b className="block">Follow-up</b>
        <Bar className="bg-success-500" />
        <Bar className="w-1/2" />
      </Tile>
    </div>
  </Frame>
);

/** Moves a campaign that was never launched to another workspace you can work in. */
function MoveDialog({
  campaign,
  workspaces,
  onClose,
}: {
  campaign: Campaign;
  workspaces: Workspace[];
  onClose: () => void;
}) {
  const [target, setTarget] = useState(workspaces[0]!.id);
  const name = workspaces.find((item) => item.id === target)?.name ?? '';
  const move = useAction(
    () => send('POST', `/campaigns/${campaign.id}/move`, { workspaceId: target }),
    {
      success: `Moved to ${name}. Open that workspace to choose its mailboxes.`,
      onSuccess: onClose,
    },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Move to Workspace"
      description={campaign.name}
      footer={
        <Button busy={move.isPending} onClick={() => move.mutate()}>
          Move
        </Button>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">Workspace</span>
        <Picker
          label="Workspace"
          value={target}
          onChange={setTarget}
          options={workspaces.map((item) => ({ value: item.id, label: item.name }))}
        />
      </div>
      <p className="mt-4 text-xs text-neutral-600">
        The steps, files, schedule, options and leads move with it. Mailboxes and the signature
        belong to this workspace, so you choose them again in the new one.
      </p>
    </Modal>
  );
}

export default function CampaignsPage() {
  const [status, setStatus] = useState<(typeof TABS)[number]['value']>('');
  const [sort, setSort] = useState<(typeof SORTS)[number]['value']>('newest');
  const [archived, setArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [hidden, setHidden] = useState<Column[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string[]>([]);
  const [moving, setMoving] = useState<Campaign | null>(null);
  const spaces = useApi<{ activeId: string; items: Workspace[] }>('/workspaces').data;
  // Only workspaces where you may change campaigns.
  const targets = (spaces?.items ?? []).filter(
    (item) => item.id !== spaces?.activeId && item.role !== 'VIEWER',
  );
  const q = useDebounced(search.trim(), 250);
  const filters = { status, sort, archived, q };
  const query = useInfiniteQuery({
    queryKey: ['/campaigns', filters],
    queryFn: ({ pageParam }): Promise<List<Campaign> & { nextCursor: string | null }> =>
      request(withParams('/api/campaigns', { ...filters, cursor: pageParam })),
    initialPageParam: '',
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const change = useAction(
    async ({ kind, ids }: { kind: Change; ids: string[] }): Promise<BulkResult | null> => {
      if (ids.length === 1 || !BULK.includes(kind)) {
        for (const id of ids) await runChange(kind, id);
        return null;
      }
      // The server changes each one on its own and says which it refused, and why.
      return send<BulkResult>('POST', '/campaigns/bulk', { action: kind as BulkChange, ids });
    },
    {
      onSuccess: (result, { kind }) => {
        setSelected(result ? result.results.filter((row) => !row.ok).map((row) => row.id) : []);
        setDeleting([]);
        if (!result) return void toast.success(DONE[kind]);
        if (result.done) {
          toast.success(`${result.done} ${result.done === 1 ? 'campaign' : 'campaigns'} changed.`);
        }
        if (result.failed) {
          const reason = result.results.find((row) => !row.ok)?.error ?? '';
          toast.error(`${result.failed} not changed, still selected. ${reason}`);
        }
      },
    },
  );
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const columns = COLUMNS.filter((column) => !hidden.includes(column));
  const first = !items.length && !status && !q && !archived;
  const start = (kind: Change, ids: string[]) =>
    kind === 'delete' ? setDeleting(ids) : change.mutate({ kind, ids });

  return (
    <Page
      title="Campaigns"
      help={[
        'Add leads: a CSV file, a lead list, or one person.',
        'Write the emails and the waiting days between them.',
        'Set the days, hours and limits, then launch.',
      ]}
    >
      {query.isPending ? (
        <SkeletonRows />
      ) : query.error ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : first ? (
        <Intro
          art={<Art />}
          title="Start your first campaign"
          text="Send a series of personal emails, and stop when a person answers."
          action={<Button onClick={() => setCreating(true)}>Create New Campaign</Button>}
          pill="Free, with no limit on campaigns"
          benefits={[
            'Follow-ups stop after a reply',
            'Test up to 26 versions of one email',
            'Limits protect each email account',
            'Send only on the days and hours you choose',
          ]}
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <PillTabs
              label="Campaign status"
              items={TABS}
              value={status}
              onChange={(value) => {
                setStatus(value);
                setSelected([]);
              }}
            />
            <SearchInput value={search} onChange={setSearch} placeholder="Search campaigns" />
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Menu
                trigger={
                  <IconButton label="Columns">
                    <Columns3 size={16} />
                  </IconButton>
                }
                items={COLUMNS.map((column) => ({
                  label: `${hidden.includes(column) ? 'Show' : 'Hide'} ${column}`,
                  onSelect: () =>
                    setHidden((value) =>
                      value.includes(column)
                        ? value.filter((item) => item !== column)
                        : [...value, column],
                    ),
                }))}
              />
              <Menu
                trigger={
                  <IconButton label="Sort">
                    <ArrowUpDown size={16} />
                  </IconButton>
                }
                items={SORTS.map((item) => ({
                  label: item.label,
                  active: item.value === sort,
                  onSelect: () => setSort(item.value),
                }))}
              />
              <IconButton
                label={archived ? 'Hide archive' : 'Show archive'}
                active={archived}
                aria-pressed={archived}
                onClick={() => {
                  setArchived((value) => !value);
                  setSelected([]);
                }}
              >
                <Archive size={16} />
              </IconButton>
              <Button onClick={() => setCreating(true)}>
                <Plus size={16} aria-hidden /> Create New Campaign
              </Button>
            </div>
          </div>
          {selected.length > 0 && (
            <div className="mb-2 flex items-center gap-2 rounded-xl bg-panel px-3 py-2 text-sm">
              {selected.length} selected
              {!archived && (
                <>
                  <Button size="sm" variant="soft" onClick={() => start('pause', selected)}>
                    Pause
                  </Button>
                  <Button size="sm" variant="soft" onClick={() => start('resume', selected)}>
                    Resume
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="soft"
                onClick={() => start(archived ? 'restore' : 'archive', selected)}
              >
                {archived ? 'Restore' : 'Archive'}
              </Button>
              <Button size="sm" variant="danger" onClick={() => start('delete', selected)}>
                Delete
              </Button>
            </div>
          )}
          {items.length ? (
            <div className="relative overflow-x-auto">
              <table className="w-full text-left md:min-w-3xl text-sm">
                <thead>
                  <tr className="border-b border-line/70 text-xs text-neutral-600">
                    <th className="hidden w-10 min-w-10 py-3 pl-3 md:table-cell">
                      <Checkbox
                        label="Select all"
                        checked={
                          selected.length === items.length
                            ? true
                            : selected.length
                              ? 'indeterminate'
                              : false
                        }
                        onChange={(value) => setSelected(value ? items.map((item) => item.id) : [])}
                      />
                    </th>
                    <th className="py-3 pl-1 font-semibold md:pl-0">Name</th>
                    {columns.map((column) => (
                      <th key={column} className="hidden py-3 pr-6 font-semibold md:table-cell">
                        {column === 'Opportunities' && (
                          <Trophy size={12} className="mr-1 inline" aria-hidden />
                        )}
                        {column}
                      </th>
                    ))}
                    <th className="py-3 pr-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((campaign) => (
                    <Row
                      key={campaign.id}
                      campaign={campaign}
                      columns={columns}
                      selected={selected.includes(campaign.id)}
                      onSelect={(value) =>
                        setSelected((ids) =>
                          value ? [...ids, campaign.id] : ids.filter((id) => id !== campaign.id),
                        )
                      }
                      onChange={(kind) => start(kind, [campaign.id])}
                      onMove={targets.length ? () => setMoving(campaign) : undefined}
                    />
                  ))}
                </tbody>
              </table>
              {query.hasNextPage && (
                <Button
                  variant="soft"
                  className="mx-auto my-4 flex"
                  busy={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  Load more
                </Button>
              )}
            </div>
          ) : (
            <Empty title="No campaigns here" text="Change the tab or the search." />
          )}
        </>
      )}
      <NewCampaign open={creating} onClose={() => setCreating(false)} />
      {moving && targets.length > 0 && (
        <MoveDialog campaign={moving} workspaces={targets} onClose={() => setMoving(null)} />
      )}
      <Confirm
        open={deleting.length > 0}
        onClose={() => setDeleting([])}
        onConfirm={() => change.mutate({ kind: 'delete', ids: deleting })}
        busy={change.isPending}
        title={
          deleting.length > 1 ? `Delete ${deleting.length} campaigns?` : 'Delete this campaign?'
        }
        message="Waiting emails are cancelled, and the statistics are removed. You cannot undo this."
        action="Delete"
      />
    </Page>
  );
}
