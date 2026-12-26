'use client';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import type { Campaign } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Field, Input } from '../ui/primitives';

export function NewCampaign({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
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
    </Modal>
  );
}
