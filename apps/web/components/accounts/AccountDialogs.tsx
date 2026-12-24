'use client';
import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { DnsResult, DomainHealth, Sender } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Load } from '../ui/feedback';
import { Modal } from '../ui/overlay';
import { Button, Field, Input, Switch } from '../ui/primitives';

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
        {({ spf, dkim, dmarc }) => (
          <ul className="divide-y divide-line/40 text-sm">
            <Result name="SPF" result={spf} />
            <Result name="DKIM" result={dkim} />
            <Result name="DMARC" result={dmarc} />
          </ul>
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
