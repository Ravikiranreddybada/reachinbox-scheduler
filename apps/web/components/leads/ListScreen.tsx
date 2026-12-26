'use client';
import { ChevronLeft, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { countOf } from '@/lib/format';
import type { Lead, LeadList, List, Paged } from '@/lib/models';
import { send, useApi } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Modal } from '../ui/overlay';
import { Button, SearchInput } from '../ui/primitives';
import { LeadForm } from './LeadForm';
import { LeadImport } from './LeadImport';
import { LeadTable } from './LeadTable';
import { SheetLinks } from './SheetLinks';

export function ListScreen({ id }: { id: string }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState(false);
  const q = useDebounced(search.trim(), 250);
  const list = useApi<List<LeadList>>('/lead-lists').data?.items.find((item) => item.id === id);
  const query = useApi<Paged<Lead>>('/leads', { listId: id, q, page, limit: 50 });
  return (
    <Page
      lead={
        <Link
          href="/lead-list"
          aria-label="Back to lead lists"
          className="rounded-md p-1 hover:bg-panel"
        >
          <ChevronLeft size={18} />
        </Link>
      }
      title={list?.name ?? 'Lead List'}
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          placeholder="Search leads"
        />
        {query.data && (
          <span className="text-neutral-600">{countOf(query.data.total, 'lead')}</span>
        )}
        <Button variant="panel" className="ml-auto" onClick={() => setAdding(true)}>
          <Plus size={15} aria-hidden /> Add Manually
        </Button>
        <SheetLinks listId={id} />
        <Button onClick={() => setImporting(true)}>
          <Upload size={15} aria-hidden /> Import CSV
        </Button>
      </div>
      <Load query={query}>
        {(data) => (
          <LeadTable
            data={data}
            onPage={setPage}
            listId={id}
            empty={
              <Empty
                title={q ? 'No lead matches' : 'This list is empty'}
                text={q ? 'Try other words.' : 'Import a CSV file, or add one person.'}
              />
            }
          />
        )}
      </Load>
      <Modal open={importing} onClose={() => setImporting(false)} title="Import Leads">
        <LeadImport
          upload={(rows) => send('POST', '/leads/import', { rows, listId: id })}
          onDone={() => setImporting(false)}
        />
      </Modal>
      <LeadForm
        open={adding}
        onClose={() => setAdding(false)}
        save={(values) => send('POST', '/leads', { ...values, listId: id })}
      />
    </Page>
  );
}
