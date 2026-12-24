'use client';
import { CalendarDays, ListFilter, PanelRight, Send, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/cn';
import { endOfDay, localZone, startOfDay } from '@/lib/dates';
import type { Paged, Thread } from '@/lib/models';
import { useApi } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Picker, Popover } from '../ui/overlay';
import { Button, buttonClass, Field, IconButton, Input, SearchInput } from '../ui/primitives';
import { FilterDialog, Keys, NO_FILTERS, Shortcuts, type ThreadFilters } from './Dialogs';
import { type Folder, FOLDERS, VIEWS } from './folders';
import { FolderChips, Rail } from './Rail';
import { Signatures } from './Signatures';
import { ThreadList } from './ThreadList';
import { ThreadView } from './ThreadView';

const ALL = [...FOLDERS, ...VIEWS];
const NO_DATES = { from: '', to: '' };

function Chip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-primary-100 px-3 py-1 text-xs text-primary-700">
      {label}
      <button type="button" aria-label={`Remove filter ${label}`} onClick={onClear}>
        <X size={12} />
      </button>
    </span>
  );
}

function DateFilter({
  value,
  onChange,
}: {
  value: typeof NO_DATES;
  onChange: (value: typeof NO_DATES) => void;
}) {
  return (
    <Popover
      className="w-64 space-y-3"
      trigger={
        <IconButton label="Filter by date" active={Boolean(value.from || value.to)}>
          <CalendarDays size={16} />
        </IconButton>
      }
    >
      <Field label="From">
        <Input
          type="date"
          max={value.to || undefined}
          value={value.from}
          onChange={(event) => onChange({ ...value, from: event.target.value })}
        />
      </Field>
      <Field label="To">
        <Input
          type="date"
          min={value.from || undefined}
          value={value.to}
          onChange={(event) => onChange({ ...value, to: event.target.value })}
        />
      </Field>
      <Button variant="ghost" className="w-full" onClick={() => onChange(NO_DATES)}>
        Clear dates
      </Button>
    </Popover>
  );
}

export function OneboxScreen() {
  const router = useRouter();
  const openId = useSearchParams().get('thread');
  const [folder, setFolder] = useState<Folder>('inbox');
  const [primary, setPrimary] = useState(true);
  const [tag, setTag] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [dates, setDates] = useState(NO_DATES);
  const [filters, setFilters] = useState<ThreadFilters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [split, setSplit] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [settings, setSettings] = useState(false);
  const [dialog, setDialog] = useState<'filters' | 'keys' | null>(null);
  const q = useDebounced(search.trim(), 250);
  const zone = localZone();
  const query = useApi<Paged<Thread>>('/threads', {
    folder,
    // Automatic replies and saved views show all mail, whatever its tab is.
    primary: ['inbox', 'unread', 'awaiting', 'done'].includes(folder) ? primary : undefined,
    tag,
    q,
    senderIds: filters.senderIds.join(','),
    campaignIds: filters.campaignIds.join(','),
    from: dates.from && startOfDay(dates.from, zone),
    to: dates.to && endOfDay(dates.to, zone),
    page,
    limit: 50,
  });
  const ids = useMemo(() => query.data?.items.map((thread) => thread.id) ?? [], [query.data]);

  const open = useCallback(
    (id: string | null) => {
      setSettings(false);
      router.replace(id ? `/onebox?thread=${id}` : '/onebox', { scroll: false });
    },
    [router],
  );
  const reset = useCallback(() => {
    setPage(1);
    setSelected([]);
    open(null);
  }, [open]);
  const goFolder = useCallback(
    (next: Folder) => {
      setFolder(next);
      reset();
    },
    [reset],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        const pressed = `${event.shiftKey ? 'shift+' : ''}${key}`;
        const match = ALL.find((item) => item.key === pressed);
        if (!match && pressed !== 'shift+k') return;
        event.preventDefault();
        if (match) goFolder(match.id);
        else setDialog('keys');
        return;
      }
      if (key === 'escape' && openId) open(null);
      if (key !== 'j' && key !== 'k') return;
      const at = openId ? ids.indexOf(openId) : -1;
      const next = ids[key === 'j' ? at + 1 : Math.max(0, at - 1)];
      if (next) open(next);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [goFolder, ids, open, openId]);

  const filterCount = filters.senderIds.length + filters.campaignIds.length;
  const filtered = Boolean(q || tag || filterCount || dates.from || dates.to);
  const list = (
    <Load query={query}>
      {(data) =>
        data.items.length ? (
          <ThreadList
            data={data}
            openId={openId}
            onOpen={open}
            narrow={split}
            selected={selected}
            onSelected={setSelected}
            onPage={(next) => {
              setPage(next);
              setSelected([]);
            }}
          />
        ) : filtered ? (
          <Empty title="No conversation matches" text="Remove a filter to see more." />
        ) : folder === 'sent' ? (
          <Empty
            title="Nothing sent yet"
            text="Answers that you send from the Onebox show up here."
          />
        ) : (
          <Empty
            title="No conversations here"
            text="Replies to your campaigns arrive in this list."
          >
            <Link href="/campaigns" className={buttonClass({}, 'rounded-full px-6')}>
              <Send size={15} aria-hidden /> Open Campaigns
            </Link>
          </Empty>
        )
      }
    </Load>
  );
  return (
    <Page
      title="Onebox"
      help={[
        'Replies to all your accounts arrive here.',
        'Tag the people who are interested.',
        'Answer now, send later, or set a reminder.',
      ]}
    >
      <div className="-mt-2 flex gap-3 md:h-[calc(100dvh-4.75rem)]">
        <Rail
          folder={folder}
          onFolder={goFolder}
          primary={primary}
          onPrimary={(value) => {
            setPrimary(value);
            reset();
          }}
          tag={tag}
          onTag={(value) => {
            setTag(value);
            reset();
          }}
          settings={settings}
          onSettings={() => setSettings(true)}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          {settings ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Signatures />
            </div>
          ) : (
            <>
              <div className={cn('mb-2 flex items-center gap-2', openId && !split && 'hidden')}>
                <SearchInput
                  className="flex-1 sm:ml-auto sm:max-w-64"
                  value={search}
                  onChange={(value) => {
                    setSearch(value);
                    setPage(1);
                  }}
                />
                <Picker
                  className="md:hidden"
                  label="Tab"
                  value={primary ? 'primary' : 'others'}
                  onChange={(value) => {
                    setPrimary(value === 'primary');
                    reset();
                  }}
                  options={[
                    { value: 'primary', label: 'Primary' },
                    { value: 'others', label: 'Others' },
                  ]}
                />
                <DateFilter
                  value={dates}
                  onChange={(value) => {
                    setDates(value);
                    setPage(1);
                  }}
                />
                <IconButton
                  label="Filters"
                  active={filterCount > 0}
                  onClick={() => setDialog('filters')}
                >
                  <ListFilter size={16} />
                </IconButton>
                <IconButton
                  label="Split view"
                  aria-pressed={split}
                  active={split}
                  className="hidden lg:grid"
                  onClick={() => setSplit((value) => !value)}
                >
                  <PanelRight size={16} />
                </IconButton>
              </div>
              {(!openId || split) && (
                <>
                  <FolderChips folder={folder} onFolder={goFolder} />
                  {filtered && (
                    <div className="mb-2 flex flex-wrap gap-2">
                      {tag && <Chip label={tag} onClear={() => setTag(null)} />}
                      {filterCount > 0 && (
                        <Chip
                          label={`${filterCount} filters`}
                          onClear={() => setFilters(NO_FILTERS)}
                        />
                      )}
                      {(dates.from || dates.to) && (
                        <Chip
                          label={`${dates.from || '…'} – ${dates.to || 'today'}`}
                          onClear={() => setDates(NO_DATES)}
                        />
                      )}
                    </div>
                  )}
                </>
              )}
              <div className="flex min-h-0 flex-1">
                {(!openId || split) && (
                  <div className={cn('min-w-0 flex-1 overflow-y-auto', split && 'max-w-[42%]')}>
                    {list}
                  </div>
                )}
                {(openId || split) && (
                  <div
                    className={cn(
                      'min-w-0 flex-1 overflow-y-auto',
                      split && 'border-l border-line/70 pl-3',
                    )}
                  >
                    {openId ? (
                      <ThreadView key={openId} id={openId} onBack={() => open(null)} />
                    ) : (
                      <p className="grid h-full place-items-center text-sm text-neutral-600">
                        No conversation selected
                      </p>
                    )}
                  </div>
                )}
              </div>
              {!openId && (
                <div className="mt-2 hidden items-center gap-5 rounded-lg bg-panel px-3 py-2 text-xs text-neutral-600 lg:flex">
                  {(['automated', 'awaiting', 'unread'] as const).map((id) => {
                    const item = ALL.find((entry) => entry.id === id)!;
                    return (
                      <span key={id} className="flex items-center gap-2">
                        <Keys value={item.key} mod /> {item.label}
                      </span>
                    );
                  })}
                  <button
                    type="button"
                    className="ml-auto flex items-center gap-2 hover:text-ink"
                    onClick={() => setDialog('keys')}
                  >
                    See more <Keys value="shift+k" mod />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {dialog === 'filters' && (
        <FilterDialog
          value={filters}
          onApply={(value) => {
            setFilters(value);
            setPage(1);
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'keys' && <Shortcuts onClose={() => setDialog(null)} />}
    </Page>
  );
}
