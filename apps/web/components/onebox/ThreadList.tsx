'use client';
import { Archive, BellRing, CheckCheck, MailOpen, PenLine } from 'lucide-react';
import { motion } from 'motion/react';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/dates';
import type { Paged, Thread } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { Avatar } from '../Avatar';
import { Pager } from '../ui/feedback';
import { Badge, Checkbox, IconButton } from '../ui/primitives';
import { useTagColor } from './Rail';

export type ThreadChange = Partial<
  Pick<Thread, 'unread' | 'done' | 'archived' | 'primary' | 'tag' | 'remindAt'>
>;

function Bulk({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const change = useAction(
    (body: ThreadChange) => send<{ changed: number }>('PATCH', '/threads', { ids, change: body }),
    { success: ({ changed }) => `${changed} conversations changed.`, onSuccess: onDone },
  );
  return (
    <div className="mb-1 flex items-center gap-1 rounded-lg bg-panel px-3 py-1 text-sm">
      <span className="mr-2">{ids.length} selected</span>
      <IconButton label="Mark as read" onClick={() => change.mutate({ unread: false })}>
        <MailOpen size={15} />
      </IconButton>
      <IconButton label="Mark as done" onClick={() => change.mutate({ done: true })}>
        <CheckCheck size={15} />
      </IconButton>
      <IconButton label="Archive" onClick={() => change.mutate({ archived: true })}>
        <Archive size={15} />
      </IconButton>
    </div>
  );
}

/** Conversation rows. `narrow` is the left column of the split view. */
export function ThreadList({
  data,
  openId,
  onOpen,
  narrow,
  selected,
  onSelected,
  onPage,
}: {
  data: Paged<Thread>;
  openId: string | null;
  onOpen: (id: string) => void;
  narrow: boolean;
  selected: string[];
  onSelected: (ids: string[]) => void;
  onPage: (page: number) => void;
}) {
  const colorOf = useTagColor();
  return (
    <div>
      {selected.length > 0 && <Bulk ids={selected} onDone={() => onSelected([])} />}
      <ul>
        {data.items.map((thread, index) => (
          <motion.li
            key={thread.id}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(index, 12) * 0.02, duration: 0.25 }}
            className={cn(
              'relative flex items-center gap-3 border-b border-line/40 px-2 py-3 transition-colors hover:bg-panel',
              openId === thread.id && 'bg-panel',
            )}
          >
            <span className="relative z-10 flex">
              <Checkbox
                label={`Select conversation with ${thread.contactEmail}`}
                checked={selected.includes(thread.id)}
                onChange={(on) =>
                  onSelected(
                    on ? [...selected, thread.id] : selected.filter((id) => id !== thread.id),
                  )
                }
              />
            </span>
            <Avatar name={thread.contactName || thread.contactEmail} size={32} />
            <button
              type="button"
              onClick={() => onOpen(thread.id)}
              className={cn(
                'grid min-w-0 flex-1 gap-x-4 text-left text-sm after:absolute after:inset-0',
                !narrow && 'lg:grid-cols-[200px_1fr] lg:items-center',
              )}
            >
              <span className={cn('truncate', thread.unread ? 'font-bold' : 'text-neutral-700')}>
                {thread.unread && (
                  <span className="mr-2 inline-block size-2 rounded-full bg-[#2a6bef]">
                    <span className="sr-only">Unread</span>
                  </span>
                )}
                {thread.contactName || thread.contactEmail}
              </span>
              <span className="min-w-0 truncate">
                <span className={cn(thread.unread && 'font-semibold')}>
                  {thread.subject || '(no subject)'}
                </span>
                <span className="text-neutral-500"> · {thread.preview}</span>
              </span>
            </button>
            <span className="flex shrink-0 flex-col items-end gap-1 text-xs text-neutral-600 lg:flex-row lg:items-center lg:gap-3">
              <span className="flex items-center gap-1.5">
                {thread.draft && <PenLine size={13} aria-label="Has a draft" />}
                {thread.remindAt && <BellRing size={13} aria-label="Reminder set" />}
                {thread.tag && (
                  <Badge>
                    <span className={colorOf(thread.tag)}>{thread.tag}</span>
                  </Badge>
                )}
              </span>
              <time dateTime={thread.lastMessageAt} className="whitespace-nowrap">
                {ago(thread.lastMessageAt)}
              </time>
            </span>
          </motion.li>
        ))}
      </ul>
      <Pager page={data.page} limit={data.limit} total={data.total} onPage={onPage} />
    </div>
  );
}
