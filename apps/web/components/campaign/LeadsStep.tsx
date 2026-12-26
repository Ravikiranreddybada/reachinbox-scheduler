'use client';
import { ArrowRightLeft, PencilLine, RotateCcw, Search, Trash2, Trophy } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { countOf, shortDate } from '@/lib/format';
import type { Campaign, CampaignLead, LeadList, List, Paged } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';
import { LeadForm } from '../leads/LeadForm';
import { LeadImport } from '../leads/LeadImport';
import { Load, Pager } from '../ui/feedback';
import { Menu } from '../ui/overlay';
import {
  Badge,
  Button,
  buttonClass,
  Checkbox,
  IconButton,
  NativeSelect,
  SearchInput,
  type Tone,
} from '../ui/primitives';

const STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: 'Not started', tone: 'neutral' },
  ACTIVE: { label: 'In sequence', tone: 'primary' },
  REPLIED: { label: 'Replied', tone: 'success' },
  COMPLETED: { label: 'Finished', tone: 'neutral' },
  BOUNCED: { label: 'Bounced', tone: 'error' },
  UNSUBSCRIBED: { label: 'Unsubscribed', tone: 'warning' },
  STOPPED: { label: 'Stopped', tone: 'warning' },
};

export function CampaignLeads({ campaignId }: { campaignId: string }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const q = useDebounced(search.trim(), 250);
  const query = useApi<Paged<CampaignLead>>(`/campaigns/${campaignId}/leads`, {
    page,
    limit: 25,
    q,
  });
  const remove = useAction(
    () =>
      send<{ removed: number; stopped: number }>('POST', `/campaigns/${campaignId}/leads/remove`, {
        ids: selected,
      }),
    {
      success: ({ removed, stopped }) =>
        `${removed} removed${stopped ? `, ${stopped} stopped (they already got an email)` : ''}.`,
      onSuccess: () => setSelected([]),
    },
  );
  const retry = useAction(
    (ids: string[]) =>
      send<{ retried: number; stillSkipped: number }>(
        'POST',
        `/campaigns/${campaignId}/leads/retry`,
        { ids },
      ),
    {
      success: ({ retried, stillSkipped }) =>
        retried
          ? `${retried} tried again.${stillSkipped ? ` ${stillSkipped} still skipped, see the reason.` : ''}`
          : 'These leads already have an email, so they cannot be tried again.',
      onSuccess: () => setSelected([]),
    },
  );
  const skipped = (query.data?.items ?? [])
    .filter((row) => selected.includes(row.id) && row.status === 'STOPPED' && !row.stepsSent)
    .map((row) => row.id);
  // Leads can move to any other campaign that has not finished.
  const others = (
    useApi<List<Campaign>>('/campaigns', { kind: 'SEQUENCE', limit: 50 }).data?.items ?? []
  ).filter((item) => item.id !== campaignId && item.status !== 'COMPLETED');
  const move = useAction(
    (target: Campaign) =>
      send<{ moved: number; alreadyThere: number; notMovable: number }>(
        'POST',
        `/campaigns/${campaignId}/leads/move`,
        { ids: selected, campaignId: target.id },
      ),
    {
      success: ({ moved, alreadyThere, notMovable }, target) =>
        [
          `${moved} moved to ${target.name}. They start there at step 1.`,
          alreadyThere ? `${alreadyThere} were there already.` : '',
          notMovable ? `${notMovable} bounced or unsubscribed, so they stay.` : '',
        ]
          .filter(Boolean)
          .join(' '),
      onSuccess: () => setSelected([]),
    },
  );
  const opportunity = useAction((row: CampaignLead) =>
    send('PATCH', `/campaigns/${campaignId}/leads/${row.id}`, { opportunity: !row.opportunity }),
  );
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">Leads in this campaign</h3>
        <div className="ml-auto flex items-center gap-2">
          {selected.length > 0 && others.length > 0 && (
            <Menu
              trigger={
                <Button size="sm" variant="soft" busy={move.isPending}>
                  <ArrowRightLeft size={13} aria-hidden /> Move {selected.length}
                </Button>
              }
              items={others.map((item) => ({
                label: item.name || 'Untitled campaign',
                onSelect: () => move.mutate(item),
              }))}
            />
          )}
          {skipped.length > 0 && (
            <Button
              size="sm"
              variant="soft"
              busy={retry.isPending}
              onClick={() => retry.mutate(skipped)}
            >
              <RotateCcw size={13} aria-hidden /> Try again {skipped.length}
            </Button>
          )}
          {selected.length > 0 && (
            <Button
              size="sm"
              variant="danger"
              busy={remove.isPending}
              onClick={() => remove.mutate()}
            >
              <Trash2 size={13} aria-hidden /> Remove {selected.length}
            </Button>
          )}
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value);
              setPage(1);
            }}
            placeholder="Search by email"
          />
        </div>
      </div>
      <Load query={query}>
        {({ items, total, limit }) =>
          items.length ? (
            <>
              <div className="relative overflow-x-auto">
                <table className="w-full min-w-2xl text-left text-sm">
                  <thead className="border-b border-line/70 text-xs text-neutral-600">
                    <tr>
                      <th className="w-9 py-2.5">
                        <Checkbox
                          label="Select this page"
                          checked={items.every((row) => selected.includes(row.id))}
                          onChange={(value) => setSelected(value ? items.map((row) => row.id) : [])}
                        />
                      </th>
                      <th className="font-semibold">Lead</th>
                      <th className="font-semibold">Company</th>
                      <th className="font-semibold">Status</th>
                      <th className="font-semibold">Last email</th>
                      <th className="font-semibold">
                        <span className="sr-only">Opportunity</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => (
                      <tr key={row.id} className="border-b border-line/40 hover:bg-panel">
                        <td className="py-3">
                          <Checkbox
                            label={`Select ${row.lead.email}`}
                            checked={selected.includes(row.id)}
                            onChange={(value) =>
                              setSelected((ids) =>
                                value ? [...ids, row.id] : ids.filter((id) => id !== row.id),
                              )
                            }
                          />
                        </td>
                        <td className="max-w-60 truncate py-3 pr-3">
                          <b className="font-semibold">
                            {`${row.lead.firstName} ${row.lead.lastName}`.trim() || row.lead.email}
                          </b>
                          <span className="block truncate text-xs text-neutral-500">
                            {row.lead.email}
                          </span>
                        </td>
                        <td className="max-w-40 truncate pr-3">{row.lead.company || '—'}</td>
                        <td>
                          <Badge tone={STATUS[row.status]?.tone}>
                            {STATUS[row.status]?.label ?? row.status}
                          </Badge>
                          {row.stopReason && (
                            <span className="block max-w-60 py-0.5 text-xs text-neutral-500">
                              {row.stopReason}
                            </span>
                          )}
                        </td>
                        <td className="text-neutral-600">
                          {row.lastContactedAt ? shortDate(row.lastContactedAt) : '—'}
                        </td>
                        <td>
                          <IconButton
                            label={row.opportunity ? 'Remove opportunity' : 'Mark as opportunity'}
                            active={row.opportunity}
                            aria-pressed={row.opportunity}
                            onClick={() => opportunity.mutate(row)}
                          >
                            <Trophy size={14} />
                          </IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} limit={limit} total={total} onPage={setPage} />
            </>
          ) : (
            <p className="py-10 text-center text-neutral-600">
              {q ? 'No lead has this address.' : 'No leads yet. Add some above.'}
            </p>
          )
        }
      </Load>
    </section>
  );
}

export function LeadsStep({ campaignId, count }: { campaignId: string; count: number }) {
  const lists = useApi<List<LeadList>>('/lead-lists').data?.items ?? [];
  const [listId, setListId] = useState('');
  const [manual, setManual] = useState(false);
  const add = (body: object) =>
    send<{ added: number; alreadyThere: number; skipped: number; merged: number }>(
      'POST',
      `/campaigns/${campaignId}/leads`,
      body,
    );
  const addList = useAction(() => add({ listId }), {
    success: ({ added, alreadyThere }) =>
      `${countOf(added, 'lead')} added${alreadyThere ? `, ${alreadyThere} were already in this campaign` : ''}.`,
    onSuccess: () => setListId(''),
  });
  return (
    <div className="space-y-10">
      <div className="grid gap-8 md:grid-cols-[1fr_auto_minmax(0,18rem)]">
        <section>
          <h3 className="mb-3 font-semibold">Bulk Add</h3>
          <Link
            href="/lead-finder"
            className={buttonClass(
              { size: 'lg' },
              'mb-3 w-full bg-primary-100 text-ink hover:bg-primary-200',
            )}
          >
            <Search size={15} aria-hidden /> Use Lead Finder
          </Link>
          <LeadImport upload={(rows) => add({ rows })} />
        </section>
        <div className="hidden flex-col items-center gap-2 text-sm text-neutral-500 italic md:flex">
          <span className="w-px flex-1 bg-line" />
          or
          <span className="w-px flex-1 bg-line" />
        </div>
        <section>
          <h3 className="mb-3 font-semibold">Add From Lead List</h3>
          <NativeSelect
            aria-label="Lead list"
            value={listId}
            onChange={(event) => setListId(event.target.value)}
          >
            <option value="">Select Lead List To Add From</option>
            {lists.map((list) => (
              <option key={list.id} value={list.id}>
                {list.name} ({list.leads})
              </option>
            ))}
          </NativeSelect>
          <Button
            className="mt-2 ml-auto flex"
            disabled={!listId}
            busy={addList.isPending}
            onClick={() => addList.mutate()}
          >
            Import Leads
          </Button>
          <h3 className="mt-6 mb-3 font-semibold">Add Via</h3>
          <button
            type="button"
            onClick={() => setManual(true)}
            className="w-full rounded-xl bg-panel p-4 text-left font-medium transition-colors hover:bg-neutral-200"
          >
            <PencilLine size={18} className="mb-3" aria-hidden />
            Add Manually
          </button>
        </section>
      </div>
      {count > 0 && <CampaignLeads campaignId={campaignId} />}
      <LeadForm
        open={manual}
        onClose={() => setManual(false)}
        save={(values) => add({ rows: [values] })}
      />
    </div>
  );
}
