'use client';
import { BookOpen, CalendarPlus, Clock, Send, Sparkles, WandSparkles, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { fillSignature, plainText } from '@/lib/content';
import { escapeHtml } from '@/lib/format';
import type {
  Account,
  KnowledgeEntry,
  List,
  ReplySource,
  Signature,
  ThreadDetail,
} from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useDebounced } from '@/lib/useDebounced';
import { MailEditor } from '../editor/MailEditor';
import { Menu, Popover } from '../ui/overlay';
import { Button, IconButton, Input, SearchInput, Textarea } from '../ui/primitives';
import { Sources } from './DraftCard';

const pad = (value: number) => String(value).padStart(2, '0');
/** The value format of a datetime-local input. */
export const localInput = (date: Date): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

export function TimePopover({
  label,
  action,
  onPick,
  children,
}: {
  label: string;
  action: string;
  onPick: (iso: string) => void;
  children: React.ReactNode;
}) {
  const [value, setValue] = useState('');
  const [tooEarly, setTooEarly] = useState(false);
  return (
    <Popover className="w-72" trigger={children}>
      {(close) => (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const at = new Date(value);
            const valid = at.getTime() > Date.now();
            setTooEarly(!valid);
            if (!valid) return;
            onPick(at.toISOString());
            close();
          }}
        >
          <label className="mb-3 block text-sm font-semibold">
            {label}
            <Input
              type="datetime-local"
              required
              className="mt-1.5"
              min={localInput(new Date())}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          {tooEarly && (
            <p role="alert" className="mb-3 text-xs text-error-600">
              Choose a time in the future.
            </p>
          )}
          <Button type="submit" className="w-full">
            {action}
          </Button>
        </form>
      )}
    </Popover>
  );
}

interface WrittenReply {
  body: string;
  sources: ReplySource[];
  handoff: { reason: string } | null;
}

function AiDraft({
  threadId,
  onDraft,
}: {
  threadId: string;
  onDraft: (html: string, sources: ReplySource[]) => void;
}) {
  const [note, setNote] = useState('');
  const [handoff, setHandoff] = useState('');
  const enabled = useApi<{ enabled: boolean }>('/ai').data?.enabled;
  const write = useAction(
    () => send<WrittenReply>('POST', '/ai/reply', { threadId, note: note.trim() }),
    {
      onSuccess: (written) => {
        setHandoff(written.handoff?.reason ?? '');
        if (!written.handoff) onDraft(written.body, written.sources);
      },
    },
  );
  if (!enabled) return null;
  return (
    <Popover
      align="start"
      className="w-80"
      trigger={
        <Button size="sm" variant="soft">
          <Sparkles size={14} aria-hidden /> Write with AI
        </Button>
      }
    >
      <Textarea
        aria-label="What do you want to say?"
        placeholder="What do you want to say? (optional)"
        maxLength={1000}
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <Button className="mt-2 w-full" busy={write.isPending} onClick={() => write.mutate()}>
        Write Draft
      </Button>
      {handoff ? (
        <p role="alert" className="mt-2 text-xs text-warning-600">
          No fact in your knowledge base answers: {handoff}. Write this one yourself, or add the
          fact first.
        </p>
      ) : (
        <p className="mt-2 text-xs text-neutral-600">
          It uses only facts from your knowledge base. Nothing is sent by itself.
        </p>
      )}
    </Popover>
  );
}

/** Plain text with blank lines as paragraphs, safe to put in the editor. */
const textToHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((part) => `<p>${escapeHtml(part).split('\n').join('<br>')}</p>`)
    .join('');

/** Inserts an FAQ answer or page from the knowledge base (I22). */
function Snippets({ onInsert }: { onInsert: (html: string) => void }) {
  const [search, setSearch] = useState('');
  const words = useDebounced(search.trim(), 250);
  const found = useApi<List<KnowledgeEntry>>('/knowledge', words ? { q: words } : {});
  return (
    <Popover
      align="start"
      className="w-80"
      trigger={
        <Button size="sm" variant="soft">
          <BookOpen size={14} aria-hidden /> Snippets
        </Button>
      }
    >
      {(done) => (
        <>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search your FAQs and pages"
            shortcut={null}
          />
          <ul className="mt-2 max-h-64 overflow-y-auto">
            {(found.data?.items ?? []).map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className="w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-neutral-200"
                  onClick={() => {
                    onInsert(textToHtml(entry.body));
                    done();
                  }}
                >
                  <b className="block truncate font-semibold">{entry.title}</b>
                  <span className="line-clamp-2 text-xs text-neutral-600">{entry.body}</span>
                </button>
              </li>
            ))}
            {found.data && !found.data.items.length && (
              <li className="px-2 py-3 text-xs text-neutral-600">
                Nothing found. Add FAQs in Settings › Knowledge Base.
              </li>
            )}
          </ul>
        </>
      )}
    </Popover>
  );
}

const TONES = [
  { mode: 'grammar', label: 'Fix spelling and grammar' },
  { mode: 'friendly', label: 'More friendly' },
  { mode: 'formal', label: 'More formal' },
  { mode: 'shorter', label: 'Shorter' },
] as const;

/** Tone and grammar (I23, I24). The result replaces the text; links and variables stay. */
function Tone({ body, onBody }: { body: string; onBody: (html: string) => void }) {
  const enabled = useApi<{ enabled: boolean }>('/ai').data?.enabled;
  const rewrite = useAction(
    (mode: (typeof TONES)[number]['mode']) =>
      send<{ body: string }>('POST', '/ai/rewrite', { html: body, mode }),
    { success: 'Text rewritten.', onSuccess: (result) => onBody(result.body) },
  );
  if (!enabled) return null;
  return (
    <Menu
      align="start"
      trigger={
        <Button
          size="sm"
          variant="soft"
          busy={rewrite.isPending}
          disabled={!plainText(body).trim()}
        >
          <WandSparkles size={14} aria-hidden /> Tone
        </Button>
      }
      items={TONES.map((tone) => ({
        label: tone.label,
        onSelect: () => rewrite.mutate(tone.mode),
      }))}
    />
  );
}

export function Composer({
  thread,
  signatures,
  onClose,
}: {
  thread: ThreadDetail;
  signatures: List<Signature>;
  onClose: () => void;
}) {
  const chosen = signatures.items.find((item) => item.isDefault)?.body;
  const signature = chosen && fillSignature(chosen, thread.sender, thread.campaignLead?.lead);
  const start = signature ? `<p></p><p></p>${signature}` : '';
  const [body, setBody] = useState(thread.draft ?? start);
  // One key per message, so a double click or a retry cannot send it twice.
  const [key] = useState(() => crypto.randomUUID());
  const saved = useRef(thread.draft);
  const sending = useRef(false);
  const settled = useDebounced(body, 900);
  const written = plainText(body).trim();
  const empty = !written || written === plainText(start).trim();
  const [draftState, setDraftState] = useState('');
  const [sources, setSources] = useState<ReplySource[] | null>(null);
  const calendarUrl = useApi<Account>('/account').data?.settings.calendarUrl;

  const settledText = plainText(settled).trim();
  const draft = settledText && settledText !== plainText(start).trim() ? settled : null;
  useEffect(() => {
    if (sending.current || draft === saved.current) return;
    saved.current = draft;
    send('PATCH', `/threads/${thread.id}`, { draft }).then(
      () => setDraftState(draft ? 'Draft saved' : ''),
      () => setDraftState('Draft not saved'),
    );
  }, [draft, thread.id]);

  const reply = useAction(
    (sendAt?: string) => {
      sending.current = true;
      return send('POST', `/threads/${thread.id}/reply`, {
        body,
        idempotencyKey: key,
        ...(sendAt ? { sendAt } : {}),
      });
    },
    {
      success: (_, sendAt) => (sendAt ? 'Reply scheduled.' : 'Reply is on its way.'),
      onSuccess: onClose,
    },
  );
  const submit = (sendAt?: string) =>
    reply.mutate(sendAt, {
      onError: () => {
        sending.current = false;
      },
    });
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-xl border border-line/70 bg-card"
    >
      <div className="flex items-center gap-2 px-4 pt-3 text-sm">
        <span className="min-w-0 truncate text-neutral-600">
          To <b className="font-semibold text-ink">{thread.contactEmail}</b> from{' '}
          {thread.sender.email}
        </span>
        <span role="status" className="ml-auto text-xs whitespace-nowrap text-neutral-500">
          {draftState}
        </span>
        <IconButton label="Close reply" className="size-7" onClick={onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <MailEditor
        value={body}
        onChange={setBody}
        placeholder="Write your reply."
        variables={false}
        autoFocus
        className="min-h-60 bg-transparent"
      />
      {sources && (
        <div className="border-t border-line/70 px-4 py-3">
          <Sources sources={sources} />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line/70 p-3">
        <AiDraft
          threadId={thread.id}
          onDraft={(html, used) => {
            setBody(`${html}${start}`);
            setSources(used);
          }}
        />
        <Snippets onInsert={(html) => setBody((current) => `${html}${current}`)} />
        {calendarUrl && (
          <Button
            size="sm"
            variant="soft"
            onClick={() =>
              setBody(
                (current) =>
                  `<p>You can pick a time here: <a href="${escapeHtml(calendarUrl)}">${escapeHtml(calendarUrl)}</a></p>${current}`,
              )
            }
          >
            <CalendarPlus size={14} aria-hidden /> Calendar Link
          </Button>
        )}
        <Tone body={body} onBody={setBody} />
        <span className="ml-auto" />
        <TimePopover label="Send at" action="Schedule Reply" onPick={submit}>
          <Button variant="soft" disabled={empty || reply.isPending}>
            <Clock size={14} aria-hidden /> Send Later
          </Button>
        </TimePopover>
        <Button busy={reply.isPending} disabled={empty} onClick={() => submit()}>
          <Send size={14} aria-hidden /> Send
        </Button>
      </div>
    </motion.div>
  );
}
