'use client';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { countOf } from '@/lib/format';
import { ago } from '@/lib/dates';
import type { List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Empty, Load } from '../ui/feedback';
import { Confirm, Modal } from '../ui/overlay';
import { Badge, Button, IconButton, SearchInput, Textarea, type Tone } from '../ui/primitives';

type Reason = 'MANUAL' | 'UNSUBSCRIBE' | 'BOUNCE' | 'COMPLAINT';
interface Entry {
  id: string;
  value: string;
  type: 'email' | 'domain';
  reason: Reason;
  createdAt: string;
}
const REASONS: Record<Reason, { label: string; tone: Tone }> = {
  MANUAL: { label: 'Added by you', tone: 'neutral' },
  UNSUBSCRIBE: { label: 'Unsubscribed', tone: 'warning' },
  BOUNCE: { label: 'Bounced', tone: 'error' },
  COMPLAINT: { label: 'Complaint', tone: 'error' },
};
const MAX_ENTRIES = 500;

function AddEntries({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const entries = text.split(/[\s,;]+/).filter(Boolean);
  const add = useAction(
    () => send<{ added: number; invalid: number }>('POST', '/blocklist', { entries }),
    {
      success: ({ added, invalid }) => `${added} added.${invalid ? ` ${invalid} not valid.` : ''}`,
      onSuccess: onClose,
    },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Add To Blocklist"
      description="These people and domains never get an email from this workspace."
      footer={
        <Button
          busy={add.isPending}
          disabled={!entries.length || entries.length > MAX_ENTRIES}
          onClick={() => add.mutate()}
        >
          Add {entries.length || ''}
        </Button>
      }
    >
      <Textarea
        autoFocus
        aria-label="Emails and domains"
        className="min-h-40"
        placeholder={'name@example.com\nexample.org'}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {entries.length > MAX_ENTRIES && (
        <p role="alert" className="mt-2 text-xs text-error-600">
          Add up to {MAX_ENTRIES} at a time.
        </p>
      )}
    </Modal>
  );
}

export function Blocklist() {
  const query = useApi<List<Entry>>('/blocklist');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/blocklist/${id}`), {
    success: 'Removed from the blocklist.',
    onSuccess: () => setRemoving(null),
  });
  return (
    <Load query={query}>
      {({ items }) => {
        const shown = items.filter((item) => item.value.includes(search.trim().toLowerCase()));
        return (
          <>
            {items.length ? (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <SearchInput value={search} onChange={setSearch} placeholder="Search blocklist" />
                  <span className="text-sm text-neutral-600">
                    {countOf(shown.length, 'entry', 'entries')}
                  </span>
                  <Button className="ml-auto" onClick={() => setAdding(true)}>
                    <Plus size={15} aria-hidden /> Add New
                  </Button>
                </div>
                <ul className="divide-y divide-line/40 border-y border-line/40">
                  {shown.map((item) => (
                    <li key={item.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="min-w-0 flex-1 truncate font-semibold">{item.value}</span>
                      <Badge tone={REASONS[item.reason].tone}>{REASONS[item.reason].label}</Badge>
                      <span className="hidden w-28 text-xs text-neutral-600 sm:block">
                        {ago(item.createdAt)}
                      </span>
                      <IconButton label={`Remove ${item.value}`} onClick={() => setRemoving(item)}>
                        <Trash2 size={15} />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Empty
                title="Your blocklist is empty"
                text="People who unsubscribe or bounce come here by themselves. You can add more."
              >
                <Button onClick={() => setAdding(true)}>
                  <Plus size={15} aria-hidden /> Add New
                </Button>
              </Empty>
            )}
            {adding && <AddEntries onClose={() => setAdding(false)} />}
            <Confirm
              open={removing !== null}
              onClose={() => setRemoving(null)}
              onConfirm={() => removing && remove.mutate(removing.id)}
              busy={remove.isPending}
              title={`Remove ${removing?.value ?? ''}?`}
              message={
                removing?.reason === 'UNSUBSCRIBE'
                  ? 'This person asked for no more emails. Remove them only if they changed their mind.'
                  : 'Campaigns can send to this address again.'
              }
              action="Remove"
            />
          </>
        );
      }}
    </Load>
  );
}
