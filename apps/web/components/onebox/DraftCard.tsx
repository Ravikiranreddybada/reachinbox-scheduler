'use client';
import { BookOpen, Check, PenLine, Send, ShieldAlert, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useState } from 'react';
import type { ReplyDraft } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { MailEditor } from '../editor/MailEditor';
import { Badge, Button } from '../ui/primitives';

/** The facts an AI answer is based on, so a person can check each one. */
export function Sources({ sources }: { sources: ReplyDraft['sources'] }) {
  if (!sources.length) {
    return (
      <p className="text-xs text-neutral-600">
        Uses no facts from your knowledge base. Check that it promises nothing.
      </p>
    );
  }
  return (
    <ul className="space-y-1.5" aria-label="Sources">
      {sources.map((source) => (
        <li key={source.id} className="flex gap-2 text-xs text-neutral-700">
          <BookOpen size={13} className="mt-0.5 shrink-0 text-neutral-500" aria-hidden />
          <span>
            <b className="font-semibold">{source.title}</b>: “{source.quote}”
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * An AI answer that waits for a person. Approve sends it (once), Edit changes
 * it first, Reject drops it. A handoff has no answer: AI found no fact.
 */
export function DraftCard({ draft, onReply }: { draft: ReplyDraft; onReply: () => void }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(draft.body);
  const approve = useAction(
    () => send('POST', `/reply-drafts/${draft.id}/approve`, editing ? { body } : {}),
    { success: 'Approved. The reply is on its way.' },
  );
  const reject = useAction(() => send('POST', `/reply-drafts/${draft.id}/reject`), {
    success: draft.status === 'HANDOFF' ? 'Dismissed.' : 'Draft rejected.',
  });

  if (draft.status === 'HANDOFF') {
    return (
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-xl border border-warning-600/40 bg-warning-100/40 p-4"
        aria-label="Needs a person"
      >
        <p className="flex items-center gap-2 text-sm font-semibold">
          <ShieldAlert size={15} className="text-warning-600" aria-hidden /> AI passed this to you
        </p>
        <p className="mt-1.5 text-sm text-neutral-700">
          No fact in your knowledge base answers: <b>{draft.handoffReason}</b>. Answer it yourself,
          or add the fact in Settings › Knowledge Base.
        </p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={onReply}>
            <PenLine size={13} aria-hidden /> Reply
          </Button>
          <Button size="sm" variant="ghost" busy={reject.isPending} onClick={() => reject.mutate()}>
            Dismiss
          </Button>
        </div>
      </motion.section>
    );
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-xl border border-primary-600/40 bg-primary-50/50 p-4"
      aria-label="AI answer waiting for approval"
    >
      <div className="mb-3 flex items-center gap-2">
        <Badge tone="primary">AI answer</Badge>
        <span className="text-xs text-neutral-600">Nothing is sent until you approve it.</span>
      </div>
      {editing ? (
        <MailEditor
          value={body}
          onChange={setBody}
          variables={false}
          autoFocus
          className="min-h-40 rounded-lg bg-card"
        />
      ) : (
        // The API cleans this HTML with an allow-list before it leaves the server.
        <div className="prose-mail text-sm" dangerouslySetInnerHTML={{ __html: draft.body }} />
      )}
      <div className="mt-3 border-t border-line/60 pt-3">
        <Sources sources={draft.sources} />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" busy={approve.isPending} onClick={() => approve.mutate()}>
          {editing ? <Send size={13} aria-hidden /> : <Check size={13} aria-hidden />}
          {editing ? 'Approve Edited and Send' : 'Approve and Send'}
        </Button>
        {!editing && (
          <Button size="sm" variant="soft" onClick={() => setEditing(true)}>
            <PenLine size={13} aria-hidden /> Edit
          </Button>
        )}
        <Button size="sm" variant="ghost" busy={reject.isPending} onClick={() => reject.mutate()}>
          <X size={13} aria-hidden /> Reject
        </Button>
      </div>
    </motion.section>
  );
}
