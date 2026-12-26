'use client';
import { Download, Ellipsis, Plus, Users } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { countOf } from '@/lib/format';
import { ago } from '@/lib/dates';
import type { LeadList, List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Bar, Frame, Tile, Wire } from '../art';
import { Page } from '../shell/Page';
import { Empty, Intro, Load } from '../ui/feedback';
import { Confirm, Menu } from '../ui/overlay';
import { Button, Card, IconButton, SearchInput } from '../ui/primitives';
import { exportLeads } from './export';
import { ListName } from './ListName';

const Art = () => (
  <Frame>
    <div className="flex w-full items-center gap-3">
      <div className="space-y-2">
        {['Maya', 'Leo', 'Ines'].map((name) => (
          <Tile key={name} className="flex w-28 items-center gap-2 py-2">
            <span className="size-4 rounded-full bg-primary-500" /> {name}
          </Tile>
        ))}
      </div>
      <Wire />
      <Tile className="w-40 animate-float space-y-3">
        <b className="block">Nordic founders</b>
        <Bar />
        <Bar className="w-4/5" />
        <Bar className="w-3/5" />
      </Tile>
    </div>
  </Frame>
);

export function ListsScreen() {
  const router = useRouter();
  const query = useApi<List<LeadList>>('/lead-lists');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<LeadList | null>(null);
  const [deleting, setDeleting] = useState<LeadList | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/lead-lists/${id}`), {
    success: 'List deleted. Its leads stay in Lead Finder.',
    onSuccess: () => setDeleting(null),
  });
  const download = useAction((list: LeadList) => exportLeads({ listId: list.id }, list.name), {
    success: (count) => `${countOf(count, 'lead')} exported.`,
  });
  return (
    <Page
      title="Lead List"
      help={[
        'Create a list, for example one per market.',
        'Import a CSV file into it, or add leads from Lead Finder.',
        'Add the whole list to a campaign with one click.',
      ]}
    >
      <Load query={query}>
        {({ items }) => {
          if (!items.length) {
            return (
              <Intro
                art={<Art />}
                title="Organize leads before outreach"
                text="Make lists of people who belong together, then use them in your campaigns."
                action={<Button onClick={() => setCreating(true)}>Create Lead List</Button>}
                pill="Free, with no limit on leads"
                benefits={[
                  'Group leads by market or topic',
                  'Use one list in many campaigns',
                  'Keep contact data in one place',
                  'Export a list at any time',
                ]}
              />
            );
          }
          const shown = items.filter((list) =>
            list.name.toLowerCase().includes(search.trim().toLowerCase()),
          );
          return (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <SearchInput value={search} onChange={setSearch} placeholder="Search lists" />
                <Button className="ml-auto" onClick={() => setCreating(true)}>
                  <Plus size={16} aria-hidden /> Create Lead List
                </Button>
              </div>
              {!shown.length && <Empty title="No list has this name" />}
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map((list, index) => (
                  <motion.li
                    key={list.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index, 10) * 0.04, duration: 0.3 }}
                  >
                    <Card className="relative p-5 transition-colors hover:border-neutral-500">
                      <div className="mb-6 flex items-start justify-between gap-3">
                        <Link
                          href={`/lead-list/${list.id}`}
                          className="min-w-0 truncate text-base font-semibold after:absolute after:inset-0"
                        >
                          {list.name}
                        </Link>
                        <div className="relative z-10 -mt-1.5 -mr-1.5">
                          <Menu
                            trigger={
                              <IconButton label={`Actions for ${list.name}`}>
                                <Ellipsis size={16} />
                              </IconButton>
                            }
                            items={[
                              { label: 'Rename', onSelect: () => setRenaming(list) },
                              {
                                label: 'Export CSV',
                                icon: <Download size={14} aria-hidden />,
                                disabled: !list.leads,
                                onSelect: () => download.mutate(list),
                              },
                              { label: 'Delete', danger: true, onSelect: () => setDeleting(list) },
                            ]}
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-sm text-neutral-600">
                        <span className="flex items-center gap-1.5">
                          <Users size={14} aria-hidden /> {countOf(list.leads, 'lead')}
                        </span>
                        <span className="text-xs">Created {ago(list.createdAt)}</span>
                      </div>
                    </Card>
                  </motion.li>
                ))}
              </ul>
            </>
          );
        }}
      </Load>
      <ListName
        open={creating}
        onClose={() => setCreating(false)}
        onDone={(id) => router.push(`/lead-list/${id}`)}
      />
      {renaming && (
        <ListName key={renaming.id} open list={renaming} onClose={() => setRenaming(null)} />
      )}
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete "${deleting?.name ?? ''}"?`}
        message="Only the list is deleted. The leads stay in Lead Finder."
        action="Delete"
      />
    </Page>
  );
}
