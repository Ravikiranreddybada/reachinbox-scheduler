'use client';
import {
  Archive,
  ArchiveRestore,
  Link2,
  Link2Off,
  UserPlus,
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
import type { Lead, List, Paged, Signature, ThreadDetail, TimelineItem } from '@/lib/models';
import { useDebounced } from '@/lib/useDebounced';
import { send, useAction, useApi } from '@/lib/query';
import { Avatar } from '../Avatar';
import { Load } from '../ui/feedback';
import { Menu, Popover } from '../ui/overlay';
import { Badge, Button, Card, IconButton, SearchInput } from '../ui/primitives';
import { Composer, TimePopover } from './Composer';
import { DraftCard } from './DraftCard';
import { useTagColor, useTags } from './Rail';
import { ThreadSummary } from './ThreadSummary';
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

const leadName = (lead: Pick<Lead, 'firstName' | 'lastName' | 'email'>) =>
  `${lead.firstName} ${lead.lastName}`.trim() || lead.email;

/** Links the conversation to a lead (I29): pick one, or make one from the contact. */
function LinkLead({ thread }: { thread: ThreadDetail }) {
  const [search, setSearch] = useState(thread.contactEmail);
  const words = useDebounced(search.trim(), 250);
  const found = useApi<Paged<Lead>>('/leads', { q: words || undefined, limit: 8 });
  const link = useAction(
    (body: { leadId: string } | { create: true }) =>
      send('POST', `/threads/${thread.id}/lead`, body),
    { success: 'Linked to the lead.' },
  );
  return (
    <Popover
      align="end"
      className="w-80"
      trigger={
        <Button size="sm" variant="soft" className="mt-3 w-full">
          <Link2 size={13} aria-hidden /> Link to a Lead
        </Button>
      }
    >
      {(done) => (
        <>
          <SearchInput
            value={search}
            onChange={setSearch}
            shortcut={null}
            placeholder="Find a lead"
          />
          <ul className="mt-2 max-h-56 overflow-y-auto">
            {(found.data?.items ?? []).map((lead) => (
              <li key={lead.id}>
                <button
                  type="button"
                  className="w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-neutral-200"
                  onClick={() => link.mutate({ leadId: lead.id }, { onSuccess: done })}
                >
                  <b className="block truncate font-semibold">{leadName(lead)}</b>
                  <span className="block truncate text-xs text-neutral-600">
                    {lead.email}
                    {lead.company ? ` · ${lead.company}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Button
            size="sm"
            variant="ghost"
            className="mt-2 w-full"
            busy={link.isPending}
            onClick={() => link.mutate({ create: true }, { onSuccess: done })}
          >
            <UserPlus size={13} aria-hidden /> New Lead from {thread.contactEmail}
          </Button>
        </>
      )}
    </Popover>
  );
}

function LeadPanel({ thread }: { thread: ThreadDetail }) {
  const { campaignLead, deal } = thread;
  const lead = thread.lead ?? campaignLead?.lead ?? null;
  const unlink = useAction(() => send('DELETE', `/threads/${thread.id}/lead`), {
    success: 'Link removed.',
  });
  const facts = lead
    ? [
        ['Email', lead.email],
        ['Company', lead.company],
        ['Job Title', lead.title],
        ['Location', lead.location],
        ['Phone', lead.phone],
        ['Steps sent', campaignLead ? String(campaignLead.stepsSent) : ''],
      ].filter(([, value]) => value)
    : [];
  return (
    <Card className="hidden w-60 shrink-0 self-start p-4 text-sm 2xl:block">
      {lead ? (
        <div className="flex items-start gap-2">
          <b className="min-w-0 flex-1 font-semibold break-words">{leadName(lead)}</b>
          {thread.lead && !campaignLead && (
            <IconButton
              label="Remove the link to this lead"
              className="size-7"
              onClick={() => unlink.mutate()}
            >
              <Link2Off size={13} />
            </IconButton>
          )}
        </div>
      ) : (
        <>
          <b className="font-semibold">{thread.contactName || thread.contactEmail}</b>
          <p className="mt-1 text-xs text-neutral-600">Not linked to a lead yet.</p>
          <LinkLead thread={thread} />
        </>
      )}
      <dl className="mt-3 space-y-2.5">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-neutral-500">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
        {campaignLead && (
          <div>
            <dt className="text-xs text-neutral-500">Campaign</dt>
            <dd>
              <Link
                href={`/campaign/${campaignLead.campaign.id}`}
                className="text-primary-600 hover:underline"
              >
                {campaignLead.campaign.name}
              </Link>
            </dd>
          </div>
        )}
        {deal && (
          <div>
            <dt className="text-xs text-neutral-500">Deal</dt>
            <dd>
              <Link href="/pipeline" className="text-primary-600 hover:underline">
                {deal.status === 'OPEN' ? deal.stage : deal.status === 'WON' ? 'Won' : 'Lost'} ·{' '}
                {deal.value.toLocaleString()}
              </Link>
            </dd>
          </div>
        )}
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
  const colorOf = useTagColor();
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
                className={thread.tag ? colorOf(thread.tag) : 'text-neutral-500'}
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
          <ThreadSummary key={thread.id} threadId={thread.id} />
          {thread.timeline.map((item) => (
            <Message key={item.id} item={item} threadId={thread.id} />
          ))}
          {thread.replyDrafts[0] && !replying && (
            <DraftCard
              key={thread.replyDrafts[0].id}
              draft={thread.replyDrafts[0]}
              onReply={() => setReplying(true)}
            />
          )}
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
