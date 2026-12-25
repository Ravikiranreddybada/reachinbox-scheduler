'use client';
import { ChevronDown, PenLine, Plus, Tag as TagIcon, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { cn } from '@/lib/cn';
import type { Account } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Popover } from '../ui/overlay';
import { Button, IconButton, Input, PillTabs, Switch } from '../ui/primitives';
import { type Folder, FOLDERS, tagColor, VIEWS } from './folders';

const SHOWN = 4;
const row =
  'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-neutral-200';

export const useTags = (): string[] => useApi<Account>('/account').data?.settings.tags ?? [];
/** The tag colour class, from the workspace's own colours. */
export function useTagColor(): (tag: string) => string {
  const chosen = useApi<Account>('/account').data?.settings.tagColors;
  return (tag) => tagColor(tag, chosen);
}

function TagEditor({ tags }: { tags: string[] }) {
  const [name, setName] = useState('');
  const save = useAction((next: string[]) =>
    send('PATCH', '/account', { settings: { tags: next } }),
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const tag = name.trim();
    if (!tag || tags.some((item) => item.toLowerCase() === tag.toLowerCase())) return;
    save.mutate([...tags, tag], { onSuccess: () => setName('') });
  };
  return (
    <Popover
      align="start"
      className="w-64"
      trigger={
        <IconButton label="Edit tags" className="size-7">
          <Plus size={14} />
        </IconButton>
      }
    >
      <form onSubmit={submit} className="mb-3 flex gap-2">
        <Input
          aria-label="New tag"
          className="h-9"
          maxLength={40}
          placeholder="New tag"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" busy={save.isPending} disabled={!name.trim()}>
          Add
        </Button>
      </form>
      <ul className="max-h-56 overflow-y-auto">
        {tags.map((tag) => (
          <li key={tag} className="flex items-center justify-between text-sm">
            <span className="truncate">{tag}</span>
            <IconButton
              label={`Remove tag ${tag}`}
              className="size-7"
              onClick={() => save.mutate(tags.filter((item) => item !== tag))}
            >
              <X size={13} />
            </IconButton>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

function More({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      className="ml-auto flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-neutral-600 hover:text-ink"
    >
      View {open ? 'less' : 'more'}
      <ChevronDown
        size={13}
        aria-hidden
        className={cn('transition-transform', open && 'rotate-180')}
      />
    </button>
  );
}

export interface RailProps {
  folder: Folder;
  onFolder: (folder: Folder) => void;
  primary: boolean;
  onPrimary: (primary: boolean) => void;
  tag: string | null;
  onTag: (tag: string | null) => void;
  settings: boolean;
  onSettings: () => void;
}

export function Rail({
  folder,
  onFolder,
  primary,
  onPrimary,
  tag,
  onTag,
  settings,
  onSettings,
}: RailProps) {
  const [allFolders, setAllFolders] = useState(false);
  const [allTags, setAllTags] = useState(false);
  const tags = useTags();
  const colorOf = useTagColor();
  const counts = useApi<Record<Folder, number>>('/threads/counts').data;
  const folders = allFolders
    ? FOLDERS
    : FOLDERS.filter((item, index) => index < SHOWN || item.id === folder);
  return (
    <aside className="hidden w-60 shrink-0 flex-col overflow-y-auto rounded-xl bg-panel p-3 md:flex">
      <PillTabs
        label="Primary or others"
        className="mb-3"
        value={primary ? 'primary' : 'others'}
        onChange={(value) => onPrimary(value === 'primary')}
        items={[
          { value: 'primary', label: 'Primary' },
          { value: 'others', label: 'Others' },
        ]}
      />
      <nav aria-label="Folders">
        {folders.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={!settings && folder === id ? 'page' : undefined}
            onClick={() => onFolder(id)}
            className={cn(row, !settings && folder === id && 'bg-neutral-200 font-semibold')}
          >
            <Icon size={14} className="text-neutral-600" aria-hidden /> {label}
            {Boolean(counts?.[id]) && (id === 'inbox' || id === 'drafts' || id === 'approvals') && (
              <span className="ml-auto text-xs text-neutral-600 tabular-nums">{counts![id]}</span>
            )}
          </button>
        ))}
      </nav>
      <More open={allFolders} onClick={() => setAllFolders((value) => !value)} />
      <p className="mt-2 mb-1 px-2 text-xs font-semibold text-neutral-700">Custom Views</p>
      {VIEWS.map(({ id, label, Icon }) => (
        <div key={id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
          <Icon size={14} className="text-neutral-600" aria-hidden /> {label}
          <span className="ml-auto">
            <Switch
              label={`Show only: ${label}`}
              checked={folder === id}
              onChange={(on) => onFolder(on ? id : 'inbox')}
            />
          </span>
        </div>
      ))}
      <div className="mt-3 flex items-center justify-between px-2">
        <p className="text-xs font-semibold text-neutral-700">Tags</p>
        <TagEditor tags={tags} />
      </div>
      {(allTags ? tags : tags.slice(0, SHOWN)).map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={tag === item}
          onClick={() => onTag(tag === item ? null : item)}
          className={cn(row, tag === item && 'bg-neutral-200 font-semibold')}
        >
          <TagIcon size={14} fill="currentColor" className={colorOf(item)} aria-hidden />
          <span className="truncate">{item}</span>
        </button>
      ))}
      {tags.length > SHOWN && <More open={allTags} onClick={() => setAllTags((value) => !value)} />}
      <button
        type="button"
        onClick={onSettings}
        className={cn(row, 'mt-auto text-neutral-700', settings && 'bg-neutral-200 font-semibold')}
      >
        <PenLine size={14} aria-hidden /> Signatures
      </button>
    </aside>
  );
}

/** On a phone the folders are one row that scrolls sideways. */
export function FolderChips({
  folder,
  onFolder,
}: {
  folder: Folder;
  onFolder: (folder: Folder) => void;
}) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-2 md:hidden">
      {[...FOLDERS, ...VIEWS].map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          aria-label={label}
          aria-current={folder === id ? 'page' : undefined}
          onClick={() => onFolder(id)}
          className={cn(
            'flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold transition-colors',
            folder === id ? 'bg-neutral-950 text-neutral-50' : 'bg-panel text-neutral-600',
          )}
        >
          <Icon size={15} aria-hidden /> {folder === id && label}
        </button>
      ))}
    </div>
  );
}
