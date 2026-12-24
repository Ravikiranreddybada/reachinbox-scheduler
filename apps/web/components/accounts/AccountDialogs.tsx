'use client';
import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { cn } from '@/lib/cn';
import { fullDateTime } from '@/lib/format';
import type {
  DnsResult,
  DomainHealth,
  HealthScore,
  List,
  Sender,
  SenderIncident,
} from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { TagInput } from '../ui/TagInput';
import { Load } from '../ui/feedback';
import { Modal } from '../ui/overlay';
import { Button, Field, Input, Switch } from '../ui/primitives';

export const healthTone = (value: number) =>
  value >= 90 ? 'text-success-600' : value >= 70 ? 'text-warning-600' : 'text-error-600';

/** Each measured part of a score, with the points it takes off. */
export function ScoreParts({ score }: { score: HealthScore }) {
  return (
    <>
      <p className="mb-3 text-sm">
        {score.score === null ? (
          <span className="text-neutral-600">
            No score yet: {score.sample} {score.sample === 1 ? 'email' : 'emails'} in the last 30
            days, and a score needs 20.
          </span>
        ) : (
          <>
            <b className={cn('text-2xl font-semibold', healthTone(score.score))}>{score.score}</b>
            <span className="text-neutral-600"> of 100, from {score.sample} emails in 30 days</span>
          </>
        )}
      </p>
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-neutral-600">
          <tr>
            <th className="py-1.5 font-semibold">Part</th>
            <th className="font-semibold">Measured</th>
            <th className="text-right font-semibold">Points lost</th>
          </tr>
        </thead>
        <tbody>
          {score.parts.map((part) => (
            <tr key={part.key} className="border-t border-line/40 align-top">
              <td className="py-2 pr-3 font-medium">{part.label}</td>
              <td className="py-2 pr-3">
                {part.value}
                <span className="block text-xs text-neutral-600">{part.note}</span>
              </td>
              <td
                className={cn(
                  'py-2 text-right tabular-nums',
                  part.lost ? 'text-error-600' : 'text-neutral-500',
                )}
              >
                {part.lost ? `-${part.lost}` : '0'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function HealthDialog({ sender, onClose }: { sender: Sender; onClose: () => void }) {
  return (
    <Modal
      open
      onClose={onClose}
      title="Health Score"
      description={sender.email}
      className="max-w-xl"
    >
      <ScoreParts
        score={{ score: sender.health, sample: sender.healthSample, parts: sender.healthParts }}
      />
    </Modal>
  );
}

const INCIDENT_TEXT: Record<SenderIncident['kind'], string> = {
  quarantined: 'Paused by SupMail',
  paused: 'Paused',
  resumed: 'Resumed',
  connection_error: 'Connection problem',
  connection_ok: 'Connection works',
  bounce_spike: 'Bounce spike',
};

/** What happened to a mailbox, newest first. */
export function IncidentsDialog({ sender, onClose }: { sender: Sender; onClose: () => void }) {
  const query = useApi<List<SenderIncident>>(`/senders/${sender.id}/incidents`);
  return (
    <Modal
      open
      onClose={onClose}
      title="Incident Timeline"
      description={sender.email}
      className="max-w-xl"
    >
      <Load query={query}>
        {({ items }) =>
          items.length ? (
            <ol className="space-y-3 border-l border-line pl-4 text-sm">
              {items.map((item) => (
                <li key={item.id}>
                  <b
                    className={cn(
                      'font-semibold',
                      (item.kind === 'quarantined' || item.kind === 'connection_error') &&
                        'text-error-600',
                    )}
                  >
                    {INCIDENT_TEXT[item.kind] ?? item.kind}
                  </b>
                  <span className="ml-2 text-xs text-neutral-500">
                    {fullDateTime(item.createdAt)}
                  </span>
                  {item.detail && <p className="text-neutral-700">{item.detail}</p>}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-neutral-600">Nothing happened to this mailbox yet.</p>
          )
        }
      </Load>
    </Modal>
  );
}

/** Labels for groups of mailboxes. A campaign can add every mailbox with a tag. */
export function TagsForm({ sender, onClose }: { sender: Sender; onClose: () => void }) {
  const [tags, setTags] = useState(sender.tags);
  const save = useAction(() => send('PATCH', `/senders/${sender.id}`, { tags }), {
    success: 'Tags saved.',
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Tags"
      description={sender.email}
      footer={
        <Button busy={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      }
    >
      <TagInput label="Tags" value={tags} onChange={setTags} max={20} />
      <p className="mt-3 text-xs text-neutral-600">
        Press Enter after each tag. In a campaign, one click adds every account with a tag.
      </p>
    </Modal>
  );
}

/** Asks for the value of a bulk change: a daily limit, or a tag. */
export function BulkValueForm({
  kind,
  count,
  busy,
  onSave,
  onClose,
}: {
  kind: 'limit' | 'tag' | 'untag';
  count: number;
  busy: boolean;
  onSave: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState('');
  const title = kind === 'limit' ? 'Daily Limit' : kind === 'tag' ? 'Add Tag' : 'Remove Tag';
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={`For ${count} ${count === 1 ? 'account' : 'accounts'}`}
      footer={
        <Button
          busy={busy}
          disabled={kind !== 'limit' && !value.trim()}
          onClick={() => onSave(value)}
        >
          Save
        </Button>
      }
    >
      {kind === 'limit' ? (
        <Field label="Emails per day" hint="Empty: no daily limit. The hourly limit still applies.">
          <Input
            type="number"
            min={1}
            max={10_000}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </Field>
      ) : (
        <Field label="Tag">
          <Input maxLength={40} value={value} onChange={(event) => setValue(event.target.value)} />
        </Field>
      )}
    </Modal>
  );
}

const whole = (text: string, max: number) =>
  Math.min(max, Math.max(1, Math.round(Number(text) || 1)));

/** The daily limit of an account, and an optional slow start for a new mailbox. */
export function LimitForm({ sender, onClose }: { sender: Sender; onClose: () => void }) {
  const [limit, setLimit] = useState(String(sender.dailyLimit ?? ''));
  const [slow, setSlow] = useState(sender.rampStartedAt !== null);
  const [start, setStart] = useState(String(sender.rampStart ?? 10));
  const [step, setStep] = useState(String(sender.rampStep ?? 5));
  const save = useAction(
    () =>
      send('PATCH', `/senders/${sender.id}`, {
        dailyLimit: limit ? whole(limit, 10_000) : null,
        ramp: slow && limit ? { start: whole(start, 1_000), step: whole(step, 1_000) } : null,
      }),
    { success: 'Daily limit saved.', onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Daily Limit"
      description={sender.email}
      footer={
        <Button busy={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      }
    >
      <div className="space-y-5">
        <Field label="Emails per day" hint="Empty: no daily limit. The hourly limit still applies.">
          <Input
            type="number"
            min={1}
            max={10_000}
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
          />
        </Field>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold">Slow Start</h3>
            <p className="text-xs text-neutral-600">
              For a new mailbox. Send few emails first, and a little more each day, up to the daily
              limit. It needs a daily limit.
            </p>
          </div>
          <Switch
            label="Slow start"
            checked={slow && Boolean(limit)}
            disabled={!limit}
            onChange={setSlow}
          />
        </div>
        {slow && limit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First day">
              <Input
                type="number"
                min={1}
                max={1_000}
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </Field>
            <Field label="More each day">
              <Input
                type="number"
                min={1}
                max={1_000}
                value={step}
                onChange={(event) => setStep(event.target.value)}
              />
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

const ICONS = {
  pass: <CircleCheck size={16} className="mt-0.5 shrink-0 text-success-600" aria-label="Good" />,
  warn: <CircleAlert size={16} className="mt-0.5 shrink-0 text-warning-600" aria-label="Check" />,
  fail: <CircleX size={16} className="mt-0.5 shrink-0 text-error-600" aria-label="Problem" />,
};

const Result = ({ name, result }: { name: string; result: DnsResult }) => (
  <li className="flex gap-3 py-3">
    {ICONS[result.state]}
    <div className="min-w-0">
      <b className="font-semibold">{name}</b>
      <p className="text-neutral-600">{result.message}</p>
      {result.record && (
        <code className="mt-1 block text-xs break-all text-neutral-500">{result.record}</code>
      )}
    </div>
  </li>
);

/** Shows the DNS records that mail servers use to trust a sender. */
export function DomainHealthDialog({ sender, onClose }: { sender: Sender; onClose: () => void }) {
  const [text, setText] = useState('');
  const [selector, setSelector] = useState('');
  const query = useApi<DomainHealth>(`/senders/${sender.id}/dns`, { selector });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = text.trim().toLowerCase();
    // The same selector again must also read DNS again.
    if (next === selector) void query.refetch();
    else setSelector(next);
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Domain Records"
      description={`Mail servers use these records to trust ${sender.email}.`}
      className="max-w-xl"
    >
      <Load query={query}>
        {({ spf, dkim, dmarc, score, mailboxes, domain }) => (
          <>
            <ul className="divide-y divide-line/40 text-sm">
              <Result name="SPF" result={spf} />
              <Result name="DKIM" result={dkim} />
              <Result name="DMARC" result={dmarc} />
            </ul>
            <h3 className="mt-5 mb-1 font-semibold">Domain Score</h3>
            <p className="mb-2 text-xs text-neutral-600">
              {domain}: these records, and the emails of the {mailboxes}{' '}
              {mailboxes === 1 ? 'account' : 'accounts'} on this domain in the last 30 days.
            </p>
            <ScoreParts score={score} />
          </>
        )}
      </Load>
      <form onSubmit={submit} className="mt-4">
        <Field label="DKIM selector" hint="Your mail provider shows it, for example: google">
          <span className="flex gap-2">
            <Input value={text} maxLength={62} onChange={(event) => setText(event.target.value)} />
            <Button type="submit" size="lg" variant="soft" busy={query.isFetching}>
              Check Again
            </Button>
          </span>
        </Field>
      </form>
    </Modal>
  );
}

/**
 * Where answers to this mailbox go. SupMail reads replies from connected
 * mailboxes only, so an address outside them gets a warning: replies sent
 * there do not stop the sequence.
 */
export function ReplyToForm({
  sender,
  mailboxes,
  onClose,
}: {
  sender: Sender;
  mailboxes: Sender[];
  onClose: () => void;
}) {
  const [address, setAddress] = useState(sender.replyTo ?? '');
  const clean = address.trim().toLowerCase();
  const save = useAction(
    (value: string | null) => send('PATCH', `/senders/${sender.id}`, { replyTo: value }),
    {
      success: (_, value) => (value ? 'Reply-to address saved.' : 'Reply-to address cleared.'),
      onSuccess: onClose,
    },
  );
  const reading = mailboxes.some((item) => item.email === clean && item.imapHost);
  return (
    <Modal
      open
      onClose={onClose}
      title="Reply-To Address"
      description={sender.email}
      footer={
        <>
          {sender.replyTo && (
            <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Clear
            </Button>
          )}
          <Button busy={save.isPending} disabled={!clean} onClick={() => save.mutate(clean)}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Address" hint="Answers to emails from this mailbox go here.">
        <Input
          type="email"
          value={address}
          maxLength={254}
          onChange={(event) => setAddress(event.target.value)}
        />
      </Field>
      {clean && clean !== sender.email && !reading && (
        <p className="mt-4 flex gap-2 text-xs text-warning-700">
          <CircleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
          SupMail does not read this inbox, so a reply sent there does not show in the Onebox and
          does not stop the follow-ups. Connect it as a mailbox with reading turned on, or stop the
          lead by hand.
        </p>
      )}
    </Modal>
  );
}

/** An own host for tracking links, so they match the domain of the sender. */
export function TrackingDomainForm({ sender, onClose }: { sender: Sender; onClose: () => void }) {
  const [domain, setDomain] = useState(sender.trackingDomain ?? '');
  const save = useAction(
    (value: string | null) =>
      send('PUT', `/senders/${sender.id}/tracking-domain`, { domain: value }),
    {
      success: (_, value) => (value ? 'Tracking domain saved.' : 'Tracking domain removed.'),
      onSuccess: onClose,
    },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Tracking Domain"
      description={sender.email}
      footer={
        <>
          {sender.trackingDomain && (
            <Button variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
              Remove
            </Button>
          )}
          <Button
            busy={save.isPending}
            disabled={!domain.trim()}
            onClick={() => save.mutate(domain.trim())}
          >
            Check and Save
          </Button>
        </>
      }
    >
      <Field label="Host" hint="For example: track.example.com">
        <Input value={domain} maxLength={253} onChange={(event) => setDomain(event.target.value)} />
      </Field>
      <p className="mt-4 text-xs text-neutral-600">
        Open and click links use this host. First point a CNAME record to this server and add a
        certificate for the host. It is saved only when it answers over HTTPS.
      </p>
    </Modal>
  );
}
