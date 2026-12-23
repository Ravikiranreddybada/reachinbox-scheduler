'use client';
import { type FormEvent, useState } from 'react';
import type { LeadList } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Field, Input } from '../ui/primitives';

/** Creates a lead list, or renames the given one. */
export function ListName({
  open,
  onClose,
  list,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  list?: Pick<LeadList, 'id' | 'name'>;
  onDone?: (id: string) => void;
}) {
  const [name, setName] = useState(list?.name ?? '');
  const save = useAction(
    () =>
      list
        ? send<{ id: string }>('PATCH', `/lead-lists/${list.id}`, { name: name.trim() })
        : send<{ id: string }>('POST', '/lead-lists', { name: name.trim() }),
    {
      success: list ? 'List renamed.' : 'Lead list created.',
      onSuccess: ({ id }) => {
        if (!list) setName('');
        onClose();
        onDone?.(id);
      },
    },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={list ? 'Rename Lead List' : 'Create a New Lead List'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="list-name" busy={save.isPending} disabled={!name.trim()}>
            {list ? 'Save' : 'Create Lead List'}
          </Button>
        </>
      }
    >
      <form id="list-name" onSubmit={submit}>
        <Field label="What Would You Like To Name It?">
          <Input
            autoFocus
            maxLength={120}
            placeholder="Lead list name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
    </Modal>
  );
}
