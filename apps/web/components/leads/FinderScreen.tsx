'use client';
import {
  Briefcase,
  Building2,
  Download,
  Globe,
  Link2,
  MapPin,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type FormEvent, useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import type { Lead, List, Paged } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Modal } from '../ui/overlay';
import { Button, Card, Field, IconButton, Input, PillTabs } from '../ui/primitives';
import { exportLeads } from './export';
import { LeadImport } from './LeadImport';
import { LeadTable } from './LeadTable';

type Filters = Partial<
  Record<
    'q' | 'name' | 'title' | 'company' | 'location' | 'domain' | 'hasLinkedin' | 'contacted',
    string
  >
>;
interface SavedSearch {
  id: string;
  name: string;
  filters: Filters;
}
const TEXT_FILTERS = [
  { key: 'name', label: 'Full Name', Icon: User, hint: 'Maya Lindqvist', group: 'Person' },
  { key: 'title', label: 'Job Titles', Icon: Briefcase, hint: 'founder, cto', group: 'Person' },
  { key: 'location', label: 'Location', Icon: MapPin, hint: 'Berlin, Lisbon', group: 'Person' },
  { key: 'company', label: 'Company Name', Icon: Building2, hint: 'Example AB', group: 'Company' },
  { key: 'domain', label: 'Domain', Icon: Globe, hint: 'example.com', group: 'Company' },
] as const;
const YES_NO = [
  { value: '', label: 'Any' },
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];
const HINTS = ['Founder Stockholm', 'Head of Sales Berlin', 'CTO Toronto'];
const RECENT = 'recent-lead-searches';
const readRecent = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? '[]') as string[];
  } catch {
    return [];
  }
};
const clean = (filters: Filters): Filters =>
  Object.fromEntries(Object.entries(filters).filter(([, value]) => value?.trim()));

/** Types one example after the other into the search box. */
function useTypedHint(active: boolean): string {
  const still = useReducedMotion();
  const [at, setAt] = useState(0);
  const cycle = HINTS.map((hint) => hint.length + 14);
  const total = cycle.reduce((sum, length) => sum + length, 0);
  useEffect(() => {
    if (!active || still) return;
    const timer = setInterval(() => setAt((value) => (value + 1) % total), 110);
    return () => clearInterval(timer);
  }, [active, still, total]);
  let rest = at;
  for (const [index, length] of cycle.entries()) {
    if (rest < length) return still ? HINTS[0]! : HINTS[index]!.slice(0, rest);
    rest -= length;
  }
  return HINTS[0]!;
}

function StartCard({
  onSearch,
  saved,
  onSaved,
}: {
  onSearch: (text: string) => void;
  saved: SavedSearch[];
  onSaved: (item: SavedSearch) => void;
}) {
  const [text, setText] = useState('');
  const [recent] = useState(readRecent);
  const hint = useTypedHint(!text);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) onSearch(text.trim());
  };
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center py-12">
      <div className="mb-8 grid size-28 animate-float place-items-center rounded-3xl bg-gradient-to-br from-primary-400 to-primary-700 shadow-card">
        <Search size={48} className="text-white" aria-hidden />
      </div>
      <Card className="w-full p-5">
        <form onSubmit={submit} className="mb-5 flex gap-2">
          <Input
            aria-label="Search your leads"
            placeholder={hint}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" size="lg" disabled={!text.trim()}>
            Search
          </Button>
        </form>
        <p className="mb-2 font-semibold">Suggested</p>
        <ul className="mb-5 divide-y divide-line/50">
          {HINTS.map((item) => (
            <li key={item}>
              <button
                type="button"
                className="w-full py-2.5 text-left text-neutral-700 hover:text-primary-600"
                onClick={() => onSearch(item)}
              >
                {item}
              </button>
            </li>
          ))}
        </ul>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div>
            <p className="mb-2 font-semibold">Saved Searches</p>
            {saved.slice(0, 4).map((item) => (
              <button
                key={item.id}
                type="button"
                className="block w-full truncate py-1 text-left text-neutral-600 hover:text-primary-600"
                onClick={() => onSaved(item)}
              >
                {item.name}
              </button>
            ))}
            {!saved.length && <span className="text-neutral-500">No Saved Searches</span>}
          </div>
          <div>
            <p className="mb-2 font-semibold">Recent Searches</p>
            {recent.slice(0, 4).map((item) => (
              <button
                key={item}
                type="button"
                className="block w-full truncate py-1 text-left text-neutral-600 hover:text-primary-600"
                onClick={() => onSearch(item)}
              >
                {item}
              </button>
            ))}
            {!recent.length && <span className="text-neutral-500">No Recent Searches</span>}
          </div>
        </div>
      </Card>
      <p className="mt-4 text-center text-xs text-neutral-500">
        This searches the leads that you imported. It does not buy or collect contact data.
      </p>
    </div>
  );
}

function FilterPanel({
  filters,
  onChange,
  saved,
  onSaved,
  onSave,
  tab,
  onTab,
}: {
  filters: Filters;
  onChange: (filters: Filters) => void;
  saved: SavedSearch[];
  onSaved: (item: SavedSearch) => void;
  onSave: () => void;
  tab: 'search' | 'saved';
  onTab: (tab: 'search' | 'saved') => void;
}) {
  const remove = useAction((id: string) => send('DELETE', `/saved-searches/${id}`), {
    success: 'Saved search deleted.',
  });
  const count = Object.keys(clean(filters)).length;
  return (
    <div className="flex h-full flex-col">
      <PillTabs
        label="Search or saved"
        value={tab}
        onChange={onTab}
        items={[
          { value: 'search', label: 'Search' },
          { value: 'saved', label: 'Saved Searches' },
        ]}
      />
      {tab === 'saved' ? (
        <ul className="mt-4 space-y-1">
          {saved.map((item) => (
            <li key={item.id} className="flex items-center rounded-lg hover:bg-panel">
              <button
                type="button"
                className="min-w-0 flex-1 truncate px-3 py-2.5 text-left"
                onClick={() => onSaved(item)}
              >
                {item.name}
              </button>
              <IconButton label={`Delete ${item.name}`} onClick={() => remove.mutate(item.id)}>
                <Trash2 size={14} />
              </IconButton>
            </li>
          ))}
          {!saved.length && (
            <li className="py-8 text-center text-neutral-600">No saved searches yet.</li>
          )}
        </ul>
      ) : (
        <>
          <div className="mt-4 flex h-8 items-center justify-between border-b border-line/70 pb-2">
            <b className="font-semibold">Filters</b>
            {count > 0 && (
              <button
                type="button"
                className="text-xs text-primary-600"
                onClick={() => onChange({})}
              >
                Clear all ({count})
              </button>
            )}
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto py-4">
            {(['Person', 'Company'] as const).map((group) => (
              <div key={group} className="space-y-3">
                <p className="text-xs text-neutral-500">{group}</p>
                {TEXT_FILTERS.filter((item) => item.group === group).map(
                  ({ key, label, Icon, hint }) => (
                    <label key={key} className="block">
                      <span className="mb-1 flex items-center gap-2 font-medium">
                        <Icon size={14} className="text-neutral-600" aria-hidden /> {label}
                      </span>
                      <Input
                        className="h-9"
                        placeholder={hint}
                        value={filters[key] ?? ''}
                        onChange={(event) => onChange({ ...filters, [key]: event.target.value })}
                      />
                    </label>
                  ),
                )}
              </div>
            ))}
            <div className="space-y-3">
              {(
                [
                  { key: 'hasLinkedin', label: 'Has LinkedIn' },
                  { key: 'contacted', label: 'Contacted Before' },
                ] as const
              ).map(({ key, label }) => (
                <div key={key}>
                  <span className="mb-1 flex items-center gap-2 font-medium">
                    <Link2 size={14} className="text-neutral-600" aria-hidden /> {label}
                  </span>
                  <PillTabs
                    label={label}
                    value={filters[key] ?? ''}
                    onChange={(value) => onChange({ ...filters, [key]: value })}
                    items={YES_NO}
                  />
                </div>
              ))}
            </div>
          </div>
          <Button className="w-full" disabled={!count} onClick={onSave}>
            Save Search
          </Button>
        </>
      )}
    </div>
  );
}

export function FinderScreen() {
  const [filters, setFilters] = useState<Filters>({});
  const [browsing, setBrowsing] = useState(false);
  const [page, setPage] = useState(1);
  const [tab, setTab] = useState<'search' | 'saved'>('search');
  const [panel, setPanel] = useState(false);
  const [importing, setImporting] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const settled = useDebounced(filters, 300);
  const active = clean(settled);
  const started = browsing || Object.keys(clean(filters)).length > 0;
  const saved = useApi<List<SavedSearch>>('/saved-searches').data?.items ?? [];
  const query = useApi<Paged<Lead>>('/leads', { ...active, page, limit: 50 });

  const change = (next: Filters) => {
    setFilters(next);
    setPage(1);
  };
  const search = (text: string) => {
    localStorage.setItem(
      RECENT,
      JSON.stringify([text, ...readRecent().filter((item) => item !== text)].slice(0, 6)),
    );
    change({ ...filters, q: text });
  };
  const open = (item: SavedSearch) => {
    change(item.filters);
    setTab('search');
  };
  const save = useAction(
    () => send('POST', '/saved-searches', { name: name.trim(), filters: clean(filters) }),
    {
      success: 'Search saved.',
      onSuccess: () => {
        setNaming(false);
        setName('');
      },
    },
  );
  const download = useAction(() => exportLeads(active, 'leads'), {
    success: (count) => `${count.toLocaleString()} leads exported.`,
  });
  const panelProps = {
    filters,
    onChange: change,
    saved,
    onSaved: open,
    onSave: () => setNaming(true),
    tab,
    onTab: setTab,
  };
  const submitName = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };

  return (
    <Page
      title="Lead Finder"
      help={[
        'Import your contacts one time.',
        'Find the right people with the filters on the left.',
        'Select them, then add them to a list or a campaign.',
      ]}
    >
      <div className="flex gap-6">
        <aside className="sticky top-16 hidden h-[calc(100dvh-5rem)] w-64 shrink-0 border-r border-line/70 pr-5 pb-2 lg:block">
          <FilterPanel {...panelProps} />
        </aside>
        <div className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {started && (
              <div className="relative w-full sm:w-72">
                <Input
                  type="search"
                  aria-label="Search your leads"
                  className="h-9"
                  placeholder="Search"
                  value={filters.q ?? ''}
                  onChange={(event) => change({ ...filters, q: event.target.value })}
                />
              </div>
            )}
            {started && query.data && (
              <span className="text-neutral-600">{query.data.total.toLocaleString()} leads</span>
            )}
            <div className="ml-auto flex gap-2">
              <Button variant="panel" className="lg:hidden" onClick={() => setPanel(true)}>
                <SlidersHorizontal size={15} aria-hidden /> Filters
              </Button>
              {started && (
                <>
                  <IconButton
                    label="Start again"
                    onClick={() => {
                      change({});
                      setBrowsing(false);
                    }}
                  >
                    <X size={16} />
                  </IconButton>
                  <IconButton
                    label="Export CSV"
                    disabled={!query.data?.total || download.isPending}
                    onClick={() => download.mutate()}
                  >
                    <Download size={16} />
                  </IconButton>
                </>
              )}
              {!started && (query.data?.total ?? 0) > 0 && (
                <Button variant="panel" onClick={() => setBrowsing(true)}>
                  Show All {query.data!.total.toLocaleString()} Leads
                </Button>
              )}
              <Button variant="panel" onClick={() => setImporting(true)}>
                <Upload size={15} aria-hidden /> Import Leads
              </Button>
            </div>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={started ? 'results' : 'start'}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25 }}
              className={cn(query.isPlaceholderData && started && 'opacity-60')}
            >
              {started ? (
                <Load query={query}>
                  {(data) => (
                    <LeadTable
                      data={data}
                      onPage={setPage}
                      empty={
                        <Empty
                          title="No lead matches"
                          text="Remove a filter, or import more leads."
                        />
                      }
                    />
                  )}
                </Load>
              ) : (
                <StartCard onSearch={search} saved={saved} onSaved={open} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <Modal open={panel} onClose={() => setPanel(false)} title="Filters">
        <FilterPanel {...panelProps} />
      </Modal>
      <Modal open={importing} onClose={() => setImporting(false)} title="Import Leads">
        <LeadImport
          upload={(rows) => send('POST', '/leads/import', { rows })}
          onDone={() => {
            setImporting(false);
            setBrowsing(true);
          }}
        />
      </Modal>
      <Modal
        open={naming}
        onClose={() => setNaming(false)}
        title="Save Search"
        footer={
          <Button type="submit" form="save-search" busy={save.isPending} disabled={!name.trim()}>
            Save
          </Button>
        }
      >
        <form id="save-search" onSubmit={submitName}>
          <Field label="Name">
            <Input
              autoFocus
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </Page>
  );
}
