'use client';
import { BookOpen, CircleHelp, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { KnowledgeEntry, List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';
import { LearnBusiness } from '../ai/LearnBusiness';
import { Empty, Load } from '../ui/feedback';
import { Confirm } from '../ui/overlay';
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  PillTabs,
  SearchInput,
  Textarea,
} from '../ui/primitives';

type Kind = KnowledgeEntry['kind'];
const BLANK = { kind: 'FAQ' as Kind, title: '', body: '' };

function EntryForm({ entry, onDone }: { entry?: KnowledgeEntry; onDone: () => void }) {
  const [values, setValues] = useState(
    entry ? { kind: entry.kind, title: entry.title, body: entry.body } : BLANK,
  );
  const [confirming, setConfirming] = useState(false);
  const save = useAction(
    () =>
      entry ? send('PATCH', `/knowledge/${entry.id}`, values) : send('POST', '/knowledge', values),
    { success: 'Saved.', onSuccess: onDone },
  );
  const remove = useAction(() => send('DELETE', `/knowledge/${entry?.id}`), {
    success: 'Deleted.',
    onSuccess: onDone,
  });
  const faq = values.kind === 'FAQ';
  return (
    <Card className="space-y-4 p-5">
      <PillTabs
        label="Kind of entry"
        value={values.kind}
        onChange={(kind) => setValues({ ...values, kind })}
        items={[
          { value: 'FAQ', label: 'FAQ' },
          { value: 'PAGE', label: 'Page' },
        ]}
      />
      <Field label={faq ? 'Question' : 'Title'}>
        <Input
          maxLength={300}
          placeholder={faq ? 'How much does it cost?' : 'Pricing and plans'}
          value={values.title}
          onChange={(event) => setValues({ ...values, title: event.target.value })}
        />
      </Field>
      <Field
        label={faq ? 'Answer' : 'Text'}
        hint="Plain facts. AI answers may quote this text, and nothing else, about your business."
      >
        <Textarea
          rows={7}
          maxLength={20_000}
          value={values.body}
          onChange={(event) => setValues({ ...values, body: event.target.value })}
        />
      </Field>
      <div className="flex items-center gap-2">
        {entry && (
          <Button variant="ghost" onClick={() => setConfirming(true)}>
            Delete
          </Button>
        )}
        <span className="ml-auto" />
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          busy={save.isPending}
          disabled={!values.title.trim() || !values.body.trim()}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      </div>
      <Confirm
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => remove.mutate()}
        busy={remove.isPending}
        title={`Delete "${entry?.title ?? ''}"?`}
        message="AI answers stop using this fact. Sent replies keep their text."
        action="Delete"
      />
    </Card>
  );
}

/** Fills the knowledge base from the website. Only with AI on. */
function ReadWebsite() {
  const enabled = useApi<{ enabled: boolean }>('/ai').data?.enabled;
  const [open, setOpen] = useState(false);
  if (!enabled) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Sparkles size={15} aria-hidden /> Read My Website
      </Button>
      <LearnBusiness open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The facts AI answers may use (I20), and the FAQ snippets of the reply editor (I22). */
export function KnowledgeBase() {
  const [search, setSearch] = useState('');
  const words = useDebounced(search.trim(), 250);
  const query = useApi<List<KnowledgeEntry>>('/knowledge', words ? { q: words } : {});
  const [open, setOpen] = useState<string | 'new' | null>(null);
  return (
    <Load query={query}>
      {({ items }) => {
        if (!items.length && !words && open !== 'new') {
          return (
            <Empty
              title="No Facts Yet"
              text="Add FAQs and short pages about your business. AI answers use only these facts and quote them, and a question they do not cover goes to you."
            >
              <div className="flex flex-wrap justify-center gap-2">
                <ReadWebsite />
                <Button variant="soft" onClick={() => setOpen('new')}>
                  <Plus size={15} aria-hidden /> Add a Fact
                </Button>
              </div>
            </Empty>
          );
        }
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search facts"
                className="max-w-sm flex-1"
              />
              <ReadWebsite />
              <Button onClick={() => setOpen('new')}>
                <Plus size={15} aria-hidden /> Add a Fact
              </Button>
            </div>
            {open === 'new' && <EntryForm onDone={() => setOpen(null)} />}
            <ul className="space-y-2">
              {items.map((entry) =>
                open === entry.id ? (
                  <li key={entry.id}>
                    <EntryForm entry={entry} onDone={() => setOpen(null)} />
                  </li>
                ) : (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => setOpen(entry.id)}
                      className="flex w-full gap-3 rounded-xl border border-line/60 bg-card p-4 text-left transition-colors hover:bg-neutral-100"
                    >
                      {entry.kind === 'FAQ' ? (
                        <CircleHelp size={16} className="mt-0.5 shrink-0 text-primary-600" />
                      ) : (
                        <BookOpen size={16} className="mt-0.5 shrink-0 text-neutral-500" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <b className="truncate text-sm font-semibold">{entry.title}</b>
                          <Badge>{entry.kind === 'FAQ' ? 'FAQ' : 'Page'}</Badge>
                        </span>
                        <span className="mt-1 line-clamp-2 block text-xs text-neutral-600">
                          {entry.body}
                        </span>
                      </span>
                    </button>
                  </li>
                ),
              )}
            </ul>
            {words && !items.length && (
              <p className="text-sm text-neutral-600">No fact matches these words.</p>
            )}
          </div>
        );
      }}
    </Load>
  );
}
