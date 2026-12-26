'use client';
import { Ellipsis, Link2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { countOf } from '@/lib/format';
import type { AiColumn, Campaign, Lead, LeadList, List, Paged } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Pager } from '../ui/feedback';
import { Confirm, Menu } from '../ui/overlay';
import { Badge, Button, Checkbox, IconButton } from '../ui/primitives';
import { LeadForm } from './LeadForm';
import { ListName } from './ListName';

const HEADERS = ['Name', 'Job Title', 'Company', 'Location', 'Lists', 'Campaigns'];
const CHECKS = {
  OK: { label: 'Domain OK', tone: 'success' },
  RISKY: { label: 'Risky', tone: 'warning' },
  INVALID: { label: 'Invalid', tone: 'error' },
} as const;
const fullName = (lead: Lead) => `${lead.firstName} ${lead.lastName}`.trim();
/** LinkedIn values come from imported files, so only real web addresses become links. */
const webUrl = (value: string) => (/^https?:\/\//i.test(value) ? value : null);

function LeadRow({
  lead,
  selected,
  onSelect,
  onEdit,
  onDelete,
}: {
  lead: Lead;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const link = webUrl(lead.linkedin);
  const name = fullName(lead) || lead.email;
  return (
    <tr className="border-b border-line/40 transition-colors hover:bg-panel">
      <td className="py-3 pl-2">
        <Checkbox label={`Select ${lead.email}`} checked={selected} onChange={onSelect} />
      </td>
      <td className="max-w-60 py-3 pr-4">
        <span className="flex items-center gap-1.5 font-semibold">
          <span className="truncate">{name}</span>
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              aria-label={`LinkedIn of ${name}`}
              className="text-primary-600"
            >
              <Link2 size={13} />
            </a>
          )}
        </span>
        <span className="flex items-center gap-1.5 text-xs text-neutral-500">
          <span className="truncate">{lead.email}</span>
          {lead.emailCheck && (
            <span title={lead.emailCheckNote}>
              <Badge tone={CHECKS[lead.emailCheck].tone}>{CHECKS[lead.emailCheck].label}</Badge>
            </span>
          )}
        </span>
      </td>
      <td className="max-w-44 truncate pr-4">{lead.title || '—'}</td>
      <td className="max-w-56 pr-4">
        <span className="block truncate">{lead.company || '—'}</span>
        {lead.research && (
          <span
            className="block truncate text-xs text-neutral-500"
            title={lead.research.status === 'FAILED' ? lead.research.error : lead.research.summary}
          >
            {lead.research.status === 'PENDING'
              ? 'Reading the website…'
              : lead.research.status === 'FAILED'
                ? `No summary: ${lead.research.error}`
                : lead.research.summary}
          </span>
        )}
      </td>
      <td className="max-w-40 truncate pr-4">{lead.location || '—'}</td>
      <td className="pr-4">
        <span className="flex flex-wrap gap-1">
          {lead.lists.length
            ? lead.lists.map((list) => <Badge key={list.id}>{list.name}</Badge>)
            : '—'}
        </span>
      </td>
      <td className="pr-4 tabular-nums">{lead.campaigns}</td>
      <td>
        <Menu
          trigger={
            <IconButton label={`Actions for ${lead.email}`}>
              <Ellipsis size={16} />
            </IconButton>
          }
          items={[
            { label: 'Edit', onSelect: onEdit },
            { label: 'Delete', danger: true, onSelect: onDelete },
          ]}
        />
      </td>
    </tr>
  );
}

/** Leads with bulk actions. `listId` adds "Remove from List". */
export function LeadTable({
  data,
  onPage,
  listId,
  empty,
}: {
  data: Paged<Lead>;
  onPage: (page: number) => void;
  listId?: string;
  empty: ReactNode;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Lead | null>(null);
  const [deleting, setDeleting] = useState<string[]>([]);
  const [naming, setNaming] = useState(false);
  const lists = useApi<List<LeadList>>('/lead-lists').data?.items ?? [];
  const campaigns =
    useApi<List<Campaign>>('/campaigns', { kind: 'SEQUENCE', limit: 50 }).data?.items.filter(
      (item) => item.status !== 'COMPLETED',
    ) ?? [];
  const columns = useApi<{ items: AiColumn[] }>('/ai-columns').data?.items ?? [];
  const clear = () => setSelected([]);
  const research = useAction(
    () => send<{ queued: number; failed: number }>('POST', '/leads/research', { ids: selected }),
    {
      success: ({ queued, failed }) =>
        `${queued} websites are being read.${failed ? ` ${failed} leads have no website or work email domain.` : ''}`,
      onSuccess: clear,
    },
  );
  const fillColumn = useAction(
    (id: string) =>
      send<{ queued: number }>('POST', `/ai-columns/${id}/run`, { leadIds: selected }),
    {
      success: ({ queued }) => `${queued} drafts are being written. Review them in AI Columns.`,
      onSuccess: clear,
    },
  );
  const addToList = useAction(
    (id: string) => send<{ added: number }>('POST', `/lead-lists/${id}/leads`, { ids: selected }),
    { success: ({ added }) => `${countOf(added, 'lead')} added to the list.`, onSuccess: clear },
  );
  const addToCampaign = useAction(
    (id: string) =>
      send<{ added: number }>('POST', `/campaigns/${id}/leads`, { leadIds: selected }),
    {
      success: ({ added }) => `${countOf(added, 'lead')} added to the campaign.`,
      onSuccess: clear,
    },
  );
  const check = useAction(
    () =>
      send<Record<'ok' | 'risky' | 'invalid' | 'unknown', number>>('POST', '/leads/check', {
        ids: selected,
      }),
    {
      success: ({ ok, risky, invalid, unknown }) =>
        `${ok} OK, ${risky} risky, ${invalid} invalid${unknown ? `, ${unknown} without an answer` : ''}.`,
      onSuccess: clear,
    },
  );
  const removeFromList = useAction(
    () =>
      send<{ removed: number }>('POST', `/lead-lists/${listId}/leads/remove`, { ids: selected }),
    { success: ({ removed }) => `${countOf(removed, 'lead')} removed.`, onSuccess: clear },
  );
  const remove = useAction(() => send('POST', '/leads/delete', { ids: deleting }), {
    success: 'Leads deleted.',
    onSuccess: () => {
      setDeleting([]);
      clear();
    },
  });
  const { items } = data;
  if (!items.length) return <>{empty}</>;
  const pageIds = items.map((lead) => lead.id);
  const picked = pageIds.filter((id) => selected.includes(id)).length;

  return (
    <>
      {selected.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-panel px-3 py-2">
          {selected.length} selected
          <Menu
            align="start"
            trigger={
              <Button size="sm" variant="soft">
                Add to List
              </Button>
            }
            items={[
              ...lists
                .filter((list) => list.id !== listId)
                .map((list) => ({ label: list.name, onSelect: () => addToList.mutate(list.id) })),
              { label: 'New list…', onSelect: () => setNaming(true) },
            ]}
          />
          <Menu
            align="start"
            trigger={
              <Button size="sm" variant="soft" disabled={!campaigns.length}>
                Add to Campaign
              </Button>
            }
            items={campaigns.map((item) => ({
              label: item.name,
              onSelect: () => addToCampaign.mutate(item.id),
            }))}
          />
          <Button
            size="sm"
            variant="soft"
            busy={check.isPending}
            title="Checks the mail domain. It does not prove that the mailbox exists."
            onClick={() => check.mutate()}
          >
            Check Emails
          </Button>
          <Button
            size="sm"
            variant="soft"
            busy={research.isPending}
            title="Reads each lead's website and keeps a short summary."
            onClick={() => research.mutate()}
          >
            Research Websites
          </Button>
          <Menu
            align="start"
            trigger={
              <Button size="sm" variant="soft">
                Fill AI Column
              </Button>
            }
            items={[
              ...columns.map((column) => ({
                label: column.name,
                onSelect: () => fillColumn.mutate(column.id),
              })),
              {
                label: 'Manage AI columns…',
                onSelect: () => window.location.assign('/ai-columns'),
              },
            ]}
          />
          {listId && (
            <Button
              size="sm"
              variant="soft"
              busy={removeFromList.isPending}
              onClick={() => removeFromList.mutate()}
            >
              Remove from List
            </Button>
          )}
          <Button size="sm" variant="danger" onClick={() => setDeleting(selected)}>
            Delete
          </Button>
        </div>
      )}
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-3xl text-left text-sm">
          <thead className="border-b border-line/70 text-xs text-neutral-600">
            <tr>
              <th className="w-10 py-3 pl-2">
                <Checkbox
                  label="Select this page"
                  checked={picked === pageIds.length ? true : picked ? 'indeterminate' : false}
                  onChange={(on) =>
                    setSelected((ids) => [
                      ...ids.filter((id) => !pageIds.includes(id)),
                      ...(on ? pageIds : []),
                    ])
                  }
                />
              </th>
              {HEADERS.map((label) => (
                <th key={label} className="pr-4 font-semibold">
                  {label}
                </th>
              ))}
              <th className="w-12">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((lead) => (
              <LeadRow
                key={lead.id}
                lead={lead}
                selected={selected.includes(lead.id)}
                onSelect={(on) =>
                  setSelected((ids) =>
                    on ? [...ids, lead.id] : ids.filter((id) => id !== lead.id),
                  )
                }
                onEdit={() => setEditing(lead)}
                onDelete={() => setDeleting([lead.id])}
              />
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={data.page} limit={data.limit} total={data.total} onPage={onPage} />
      {editing && (
        <LeadForm
          key={editing.id}
          open
          lead={editing}
          onClose={() => setEditing(null)}
          save={(values) => send('PATCH', `/leads/${editing.id}`, values)}
        />
      )}
      <ListName
        open={naming}
        onClose={() => setNaming(false)}
        onDone={(id) => addToList.mutate(id)}
      />
      <Confirm
        open={deleting.length > 0}
        onClose={() => setDeleting([])}
        onConfirm={() => remove.mutate()}
        busy={remove.isPending}
        title={`Delete ${deleting.length} ${deleting.length === 1 ? 'lead' : 'leads'}?`}
        message="They are removed from all lists and campaigns. You cannot undo this."
        action="Delete"
      />
    </>
  );
}
