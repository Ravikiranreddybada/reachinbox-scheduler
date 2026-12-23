'use client';
import {
  Archive,
  ArchiveRestore,
  BellOff,
  BellRing,
  CheckCheck,
  ChevronLeft,
  Mail,
  MoveRight,
  Reply,
  Tag as TagIcon,
} from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/dates';
import type { List, Signature, ThreadDetail, TimelineItem } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Avatar } from '../Avatar';
import { Load } from '../ui/feedback';
import { Menu } from '../ui/overlay';
import { Badge, Button, Card, IconButton } from '../ui/primitives';
import { Composer, TimePopover } from './Composer';
import { tagColor } from './folders';
import { useTags } from './Rail';
import type { ThreadChange } from './ThreadList';

const STATUS: Record<string, { label: string; tone: 'primary' | 'warning' | 'error' } | undefined> =
  {
    SCHEDULED: { label: 'Scheduled', tone: 'primary' },
    PROCESSING: { label: 'Sending', tone: 'warning' },
    FAILED: { label: 'Failed', tone: 'error' },
  };

function Message({ item, threadId }: { item: TimelineItem; threadId: string }) {
  const cancel = useAction(() => send('DELETE', `/threads/${threadId}/replies/${item.id}`), {
    success: 'Reply cancelled.',
  });
  const status = STATUS[item.status];
  const mine = item.direction === 'OUTBOUND';
  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn(
        'rounded-xl border border-line/60 p-4',
        mine ? 'ml-4 bg-primary-50/60 sm:ml-12' : 'mr-4 bg-card sm:mr-12',
      )}
    >
      <header className="mb-3 flex items-center gap-3">
        <Avatar name={item.fromName || item.from} size={30} />
        <div className="min-w-0 text-sm">
          <b className="block truncate font-semibold">{item.fromName || item.from}</b>
          <span className="block truncate text-xs text-neutral-600">to {item.to}</span>
        </div>
        <span className="ml-auto flex items-center gap-2 text-xs whitespace-nowrap text-neutral-600">
          {status && <Badge tone={status.tone}>{status.label}</Badge>}
          <time dateTime={item.at} title={new Date(item.at).toLocaleString()}>
            {ago(item.at)}
          </time>
          {item.status === 'SCHEDULED' && (
            <Button
              size="sm"
              variant="ghost"
              busy={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              Cancel
            </Button>
          )}
        </span>
      </header>
      {item.html ? (
        // The API cleans this HTML with an allow-list before it leaves the server.
        <div className="prose-mail text-sm" dangerouslySetInnerHTML={{ __html: item.html }} />
      ) : (
        <p className="text-sm whitespace-pre-wrap">{item.text}</p>
      )}
    </motion.article>
  );
}

function LeadPanel({ thread }: { thread: ThreadDetail }) {
  const { campaignLead } = thread;
  if (!campaignLead) return null;
  const { lead, campaign } = campaignLead;
  const facts = [
    ['Email', lead.email],
    ['Company', lead.company],
    ['Job Title', lead.title],
    ['Location', lead.location],
    ['Phone', lead.phone],
    ['Steps sent', String(campaignLead.stepsSent)],
  ].filter(([, value]) => value);
  return (
    <Card className="hidden w-60 shrink-0 self-start p-4 text-sm 2xl:block">
      <b className="font-semibold">{`${lead.firstName} ${lead.lastName}`.trim() || lead.email}</b>
      <dl className="mt-3 space-y-2.5">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-neutral-500">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
        <div>
          <dt className="text-xs text-neutral-500">Campaign</dt>
          <dd>
            <Link href={`/campaign/${campaign.id}`} className="text-primary-600 hover:underline">
              {campaign.name}
            </Link>
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function Conversation({
  thread,
  signatures,
  onBack,
}: {
  thread: ThreadDetail;
  signatures: List<Signature>;
  onBack: () => void;
}) {
  const [replying, setReplying] = useState(Boolean(thread.draft));
  const tags = useTags();
  const change = useAction((body: ThreadChange) => send('PATCH', `/threads/${thread.id}`, body));
  const { mutate } = change;
  const [firstUnread] = useState(thread.unread);
  useEffect(() => {
    if (firstUnread) mutate({ unread: false });
  }, [firstUnread, mutate]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (target.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      if (event.key === 'r') {
        event.preventDefault();
        setReplying(true);
      }
      if (event.key === 'e') mutate({ done: !thread.done });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mutate, thread.done]);

  return (
    <>
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-line/60 bg-canvas pb-2">
        <IconButton label="Back to the list" onClick={onBack}>
          <ChevronLeft size={17} />
        </IconButton>
        <h2 className="min-w-40 flex-1 truncate text-base font-semibold">
          {thread.subject || '(no subject)'}
        </h2>
        <Menu
          trigger={
            <Button size="sm" variant="panel">
              <TagIcon
                size={13}
                fill="currentColor"
                aria-hidden
                className={thread.tag ? tagColor(thread.tag) : 'text-neutral-500'}
              />
              {thread.tag ?? 'Tag'}
            </Button>
          }
          items={[
            ...tags.map((tag) => ({
              label: tag,
              active: tag === thread.tag,
              onSelect: () => mutate({ tag }),
            })),
            thread.tag !== null && { label: 'Remove tag', onSelect: () => mutate({ tag: null }) },
          ]}
        />
        <IconButton
          label={thread.done ? 'Mark as not done' : 'Mark as done'}
          active={thread.done}
          onClick={() => mutate({ done: !thread.done })}
        >
          <CheckCheck size={16} />
        </IconButton>
        {thread.remindAt ? (
          <IconButton
            label={`Remove reminder of ${new Date(thread.remindAt).toLocaleString()}`}
            active
            onClick={() => mutate({ remindAt: null })}
          >
            <BellOff size={16} />
          </IconButton>
        ) : (
          <TimePopover
            label="Remind me at"
            action="Set Reminder"
            onPick={(remindAt) => mutate({ remindAt })}
          >
            <IconButton label="Remind me">
              <BellRing size={16} />
            </IconButton>
          </TimePopover>
        )}
        <IconButton label="Mark as unread" onClick={() => mutate({ unread: true })}>
          <Mail size={16} />
        </IconButton>
        <IconButton
          label={thread.primary ? 'Move to Others' : 'Move to Primary'}
          onClick={() => mutate({ primary: !thread.primary })}
        >
          <MoveRight size={16} />
        </IconButton>
        <IconButton
          label={thread.archived ? 'Move to inbox' : 'Archive'}
          onClick={() => mutate({ archived: !thread.archived })}
        >
          {thread.archived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
        </IconButton>
      </header>
      <div className="flex gap-4 py-4">
        <div className="min-w-0 flex-1 space-y-4">
          {thread.timeline.map((item) => (
            <Message key={item.id} item={item} threadId={thread.id} />
          ))}
          {replying ? (
            <Composer thread={thread} signatures={signatures} onClose={() => setReplying(false)} />
          ) : (
            <Button onClick={() => setReplying(true)}>
              <Reply size={15} aria-hidden /> Reply
            </Button>
          )}
        </div>
        <LeadPanel thread={thread} />
      </div>
    </>
  );
}

export function ThreadView({ id, onBack }: { id: string; onBack: () => void }) {
  const thread = useApi<ThreadDetail>(`/threads/${id}`);
  const signatures = useApi<List<Signature>>('/signatures');
  return (
    <Load query={signatures}>
      {(items) => (
        <Load query={thread}>
          {(detail) =>
            // The previous conversation stays in the cache for a moment after a change.
            detail.id === id && <Conversation thread={detail} signatures={items} onBack={onBack} />
          }
        </Load>
      )}
    </Load>
  );
}
