'use client';
import { Pencil } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import type { Account } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useApp } from '../AppProvider';
import { Avatar } from '../Avatar';
import { Load } from '../ui/feedback';
import { Button, Card, Field, Input } from '../ui/primitives';

const SIZE = 256;

/** Cuts the middle square of a picture and makes it small, so it fits in the profile. */
async function toAvatar(file: File): Promise<string> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This file is not a picture.');
  });
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  canvas
    .getContext('2d')!
    .drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      SIZE,
      SIZE,
    );
  return canvas.toDataURL('image/jpeg', 0.85);
}

function ProfileForm({ account }: { account: Account }) {
  const { reloadUser } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const space = account.name.indexOf(' ');
  const [first, setFirst] = useState(space < 0 ? account.name : account.name.slice(0, space));
  const [last, setLast] = useState(space < 0 ? '' : account.name.slice(space + 1));
  const name = `${first.trim()} ${last.trim()}`.trim();
  const save = useAction(
    (values: { name?: string; avatarUrl?: string | null }) => send('PATCH', '/account', values),
    { success: 'Profile updated.', onSuccess: () => void reloadUser() },
  );
  const photo = useAction(async (file: File) =>
    save.mutateAsync({ avatarUrl: await toAvatar(file) }),
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name) save.mutate({ name });
  };
  return (
    <form onSubmit={submit}>
      <Card className="space-y-5 bg-panel p-5">
        <div className="flex items-center gap-4">
          <Avatar name={account.name} src={account.avatarUrl} size={64} />
          <Button variant="soft" busy={photo.isPending} onClick={() => input.current?.click()}>
            <Pencil size={14} aria-hidden /> Change Photo
          </Button>
          {account.avatarUrl && (
            <Button variant="ghost" onClick={() => save.mutate({ avatarUrl: null })}>
              Remove
            </Button>
          )}
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Choose a photo"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) photo.mutate(file);
              event.target.value = '';
            }}
          />
        </div>
        <Field label="Email">
          <Input value={account.email} disabled />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First Name">
            <Input
              maxLength={60}
              autoComplete="given-name"
              value={first}
              onChange={(event) => setFirst(event.target.value)}
            />
          </Field>
          <Field label="Last Name">
            <Input
              maxLength={59}
              autoComplete="family-name"
              value={last}
              onChange={(event) => setLast(event.target.value)}
            />
          </Field>
        </div>
      </Card>
      <div className="mt-4 flex justify-end">
        <Button
          type="submit"
          busy={save.isPending}
          disabled={!first.trim() || name === account.name}
        >
          Update Details
        </Button>
      </div>
    </form>
  );
}

export function Profile() {
  const query = useApi<Account>('/account');
  return <Load query={query}>{(account) => <ProfileForm account={account} />}</Load>;
}
