'use client';
import { Bot } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import type { Campaign } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Field, Input } from '../ui/primitives';

export function NewCampaign({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const aiEnabled = useApi<{ enabled: boolean }>('/ai').data?.enabled;
  const create = useAction(
    () =>
      send<Campaign>('POST', '/campaigns', {
        name: name.trim(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    { onSuccess: ({ id }) => router.push(`/campaign/${id}`) },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) create.mutate();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create New Campaign"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-campaign" busy={create.isPending} disabled={!name.trim()}>
            Create
          </Button>
        </>
      }
    >
      <form id="new-campaign" onSubmit={submit}>
        <Field label="Campaign Name">
          <Input
            autoFocus
            maxLength={120}
            placeholder="For example: January founders"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
      {aiEnabled && (
        <Link
          href="/ai"
          className="mt-4 flex items-center gap-3 rounded-xl border border-line/70 p-4 text-sm transition-colors hover:border-primary-500 hover:bg-primary-50"
        >
          <Bot size={18} className="shrink-0 text-primary-600" aria-hidden />
          <span>
            <b className="block font-semibold">Let AI agents make it</b>
            <span className="text-neutral-600">
              They choose the leads and write the emails. You get a draft.
            </span>
          </span>
        </Link>
      )}
    </Modal>
  );
}
