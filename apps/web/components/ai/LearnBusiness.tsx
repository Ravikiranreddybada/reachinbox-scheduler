'use client';
import { useState } from 'react';
import type { BusinessFact } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Checkbox, Field, Input, Textarea } from '../ui/primitives';

/** Facts AI found on a website. The person corrects them and keeps the true ones. */
export function FactReview({ facts, onSaved }: { facts: BusinessFact[]; onSaved?: () => void }) {
  const [rows, setRows] = useState(() => facts.map((fact) => ({ ...fact, keep: true })));
  const kept = rows.filter((row) => row.keep && row.text.trim());
  const save = useAction(
    () =>
      send<{ saved: number }>('POST', '/knowledge/bulk', {
        items: kept.map((row) => ({ kind: 'PAGE', title: row.title, body: row.text.trim() })),
      }),
    {
      success: ({ saved }) => `${saved} facts saved. AI uses them from now on.`,
      onSuccess: onSaved,
    },
  );
  const change = (index: number, patch: Partial<(typeof rows)[number]>) =>
    setRows(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="space-y-3">
      <ul className="space-y-3">
        {rows.map((row, index) => (
          <li key={`${index}:${row.title}`} className="flex gap-3">
            <span className="pt-1">
              <Checkbox
                label={`Keep ${row.title}`}
                checked={row.keep}
                onChange={(keep) => change(index, { keep })}
              />
            </span>
            <span className="min-w-0 flex-1">
              <b className="block text-sm font-semibold">{row.title}</b>
              <Textarea
                aria-label={row.title}
                className="mt-1 min-h-16 text-sm"
                maxLength={20_000}
                disabled={!row.keep}
                value={row.text}
                onChange={(event) => change(index, { text: event.target.value })}
              />
            </span>
          </li>
        ))}
      </ul>
      <Button size="sm" busy={save.isPending} disabled={!kept.length} onClick={() => save.mutate()}>
        Save {kept.length} Facts
      </Button>
    </div>
  );
}

/** Website in, facts out. Nothing is kept until the person saves it. */
export function LearnBusiness({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [website, setWebsite] = useState('');
  const [facts, setFacts] = useState<BusinessFact[] | null>(null);
  const close = () => {
    setFacts(null);
    onClose();
  };
  const read = useAction(
    () => send<{ facts: BusinessFact[] }>('POST', '/ai/business', { website: website.trim() }),
    { onSuccess: (result) => setFacts(result.facts) },
  );
  return (
    <Modal
      open={open}
      onClose={close}
      className="max-w-xl"
      title="Learn my business"
      description="AI reads your website and lists what it says. You check the facts before they are saved."
    >
      {facts?.length ? (
        <FactReview facts={facts} onSaved={close} />
      ) : (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            read.mutate();
          }}
        >
          <Field
            label="Your website"
            error={facts ? 'AI found no facts on this website. Try another page.' : undefined}
          >
            <Input
              value={website}
              maxLength={500}
              inputMode="url"
              placeholder="example.com"
              onChange={(event) => setWebsite(event.target.value)}
            />
          </Field>
          <Button type="submit" busy={read.isPending} disabled={website.trim().length < 4}>
            {read.isPending ? 'Reading your website…' : 'Read My Website'}
          </Button>
        </form>
      )}
    </Modal>
  );
}
