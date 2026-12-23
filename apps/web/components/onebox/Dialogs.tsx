'use client';
import { useState } from 'react';
import type { Campaign, List, Paged, Sender } from '@/lib/models';
import { useApi } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Checkbox, PillTabs, SearchInput } from '../ui/primitives';
import { FOLDERS, VIEWS } from './folders';

export interface ThreadFilters {
  senderIds: string[];
  campaignIds: string[];
}
export const NO_FILTERS: ThreadFilters = { senderIds: [], campaignIds: [] };

export function FilterDialog({
  value,
  onApply,
  onClose,
}: {
  value: ThreadFilters;
  onApply: (value: ThreadFilters) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [tab, setTab] = useState<keyof ThreadFilters>('senderIds');
  const [search, setSearch] = useState('');
  const senders = useApi<List<Sender>>('/senders').data?.items ?? [];
  const campaigns = useApi<Paged<Campaign>>('/campaigns', { limit: 50 }).data?.items ?? [];
  const options =
    tab === 'senderIds'
      ? senders.map(({ id, email }) => ({ id, label: email }))
      : campaigns.map(({ id, name }) => ({ id, label: name }));
  const shown = options.filter((item) =>
    item.label.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const picked = draft[tab];
  const set = (ids: string[]) => setDraft({ ...draft, [tab]: ids });
  return (
    <Modal
      open
      onClose={onClose}
      title="Filters"
      footer={
        <>
          <Button variant="ghost" onClick={() => setDraft(NO_FILTERS)}>
            Clear
          </Button>
          <Button
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            Apply Filter
          </Button>
        </>
      }
    >
      <PillTabs
        label="Filter by"
        value={tab}
        onChange={(next) => {
          setTab(next);
          setSearch('');
        }}
        items={[
          {
            value: 'senderIds',
            label: `Accounts${draft.senderIds.length ? ` (${draft.senderIds.length})` : ''}`,
          },
          {
            value: 'campaignIds',
            label: `Campaigns${draft.campaignIds.length ? ` (${draft.campaignIds.length})` : ''}`,
          },
        ]}
      />
      <SearchInput
        className="my-4 sm:w-full"
        shortcut={null}
        value={search}
        onChange={setSearch}
        placeholder={tab === 'senderIds' ? 'Search for Accounts' : 'Search for Campaigns'}
      />
      <ul className="max-h-60 space-y-3 overflow-y-auto">
        {shown.map(({ id, label }) => (
          <li key={id} className="flex items-center gap-2.5 text-sm">
            <Checkbox
              label={label}
              checked={picked.includes(id)}
              onChange={(on) => set(on ? [...picked, id] : picked.filter((item) => item !== id))}
            />
            <span className="truncate">{label}</span>
          </li>
        ))}
        {!shown.length && <li className="py-6 text-center text-neutral-600">Nothing found.</li>}
      </ul>
    </Modal>
  );
}

const MORE = [
  { label: 'Next conversation', key: 'J' },
  { label: 'Previous conversation', key: 'K' },
  { label: 'Reply', key: 'R' },
  { label: 'Mark as done', key: 'E' },
  { label: 'Search', key: 'S' },
  { label: 'Back to the list', key: 'Esc' },
];
export const Keys = ({ value, mod }: { value: string; mod?: boolean }) => (
  <span className="flex items-center gap-1">
    {[...(mod ? ['⌘/Ctrl'] : []), ...value.split('+')].map((key) => (
      <kbd
        key={key}
        className="grid h-5 min-w-5 place-items-center rounded bg-neutral-200 px-1.5 text-[11px] text-neutral-700 capitalize"
      >
        {key}
      </kbd>
    ))}
  </span>
);

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const [search, setSearch] = useState('');
  const all = [
    ...[...FOLDERS, ...VIEWS].map(({ label, key }) => ({ label, key, mod: true })),
    ...MORE.map((item) => ({ ...item, mod: false })),
  ];
  return (
    <Modal open onClose={onClose} title="Keyboard Shortcuts">
      <SearchInput
        className="mb-3 sm:w-full"
        shortcut={null}
        value={search}
        onChange={setSearch}
        placeholder="Search for shortcuts"
      />
      <ul>
        {all
          .filter(({ label }) => label.toLowerCase().includes(search.trim().toLowerCase()))
          .map(({ label, key, mod }) => (
            <li
              key={label}
              className="flex items-center justify-between rounded-lg px-2 py-2.5 text-sm hover:bg-panel"
            >
              {label} <Keys value={key} mod={mod} />
            </li>
          ))}
      </ul>
    </Modal>
  );
}
