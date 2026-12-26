'use client';
import { Ellipsis, Plus, RotateCcw } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ago } from '@/lib/dates';
import type { List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { CopyButton } from '../insights/VisitorsScreen';
import { Empty, Load } from '../ui/feedback';
import { Confirm, Menu, Modal } from '../ui/overlay';
import { Badge, Button, Checkbox, Field, IconButton, Input } from '../ui/primitives';

interface Hook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  createdAt: string;
  lastStatus: string | null;
}
interface Delivery {
  id: string;
  event: string;
  status: string;
  createdAt: string;
  error: string | null;
  replayOfId: string | null;
}

function HookForm({
  hook,
  events,
  onClose,
}: {
  hook?: Hook;
  events: string[];
  onClose: () => void;
}) {
  const [url, setUrl] = useState(hook?.url ?? '');
  const [picked, setPicked] = useState<string[]>(hook?.events ?? events);
  const [secret, setSecret] = useState('');
  const save = useAction(
    () => {
      const body = { url: url.trim(), events: picked };
      return hook
        ? send<{ secret?: string }>('PATCH', `/webhooks/${hook.id}`, body)
        : send<{ secret?: string }>('POST', '/webhooks', body);
    },
    {
      success: 'Webhook saved.',
      onSuccess: (result) => (result.secret ? setSecret(result.secret) : onClose()),
    },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim() && picked.length) save.mutate();
  };
  if (secret) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Copy the signing secret now"
        description="It is shown only one time. Use it to check that a message is from this app."
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div className="flex items-center gap-2 rounded-lg bg-panel py-1 pr-1 pl-3">
          <code className="min-w-0 flex-1 text-xs break-all">{secret}</code>
          <CopyButton text={secret} label="Copy the secret" />
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={hook ? 'Edit Webhook' : 'Add Webhook'}
      footer={
        <Button
          type="submit"
          form="webhook"
          busy={save.isPending}
          disabled={!url.trim() || !picked.length}
        >
          Save
        </Button>
      }
    >
      <form id="webhook" onSubmit={submit} className="space-y-4">
        <Field label="URL" hint="The app sends a POST request with JSON to it.">
          <Input
            autoFocus
            type="url"
            placeholder="https://example.com/hook"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Events</legend>
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {events.map((name) => (
              <li key={name} className="flex items-center gap-2 text-sm">
                <Checkbox
                  label={name}
                  checked={picked.includes(name)}
                  onChange={(on) =>
                    setPicked(on ? [...picked, name] : picked.filter((item) => item !== name))
                  }
                />
                {name}
              </li>
            ))}
          </ul>
        </fieldset>
      </form>
    </Modal>
  );
}

function Deliveries({ hook, onClose }: { hook: Hook; onClose: () => void }) {
  const query = useApi<List<Delivery>>(`/webhooks/${hook.id}/deliveries`);
  const one = useAction(
    (id: string) => send('POST', `/webhooks/${hook.id}/deliveries/${id}/replay`),
    { success: 'Sent again.' },
  );
  const failed = useAction(
    () => send<{ replayed: number; underway: number }>('POST', `/webhooks/${hook.id}/replay`, {}),
    {
      success: ({ replayed, underway }) => {
        if (replayed) return `${replayed} failed deliveries sent again.`;
        return underway ? 'These are on their way already.' : 'Nothing is left to send again.';
      },
    },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Last Deliveries"
      description={hook.url}
      footer={
        <Button
          variant="soft"
          disabled={!hook.active}
          busy={failed.isPending}
          onClick={() => failed.mutate()}
        >
          <RotateCcw size={14} aria-hidden /> Replay Failed (24 h)
        </Button>
      }
    >
      <Load query={query}>
        {({ items }) => (
          <ul className="divide-y divide-line/40 text-sm">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block">
                    {item.event}
                    {item.replayOfId && <span className="text-xs text-neutral-500"> · replay</span>}
                  </span>
                  {item.error && (
                    <span className="block truncate text-xs text-neutral-500">{item.error}</span>
                  )}
                </span>
                <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                <span className="ml-auto text-xs whitespace-nowrap text-neutral-600">
                  {ago(item.createdAt)}
                </span>
                <IconButton
                  label={`Send ${item.event} again`}
                  disabled={!hook.active || item.status === 'PENDING'}
                  onClick={() => one.mutate(item.id)}
                >
                  <RotateCcw size={14} />
                </IconButton>
              </li>
            ))}
            {!items.length && (
              <li className="py-6 text-center text-neutral-600">Nothing was sent yet.</li>
            )}
          </ul>
        )}
      </Load>
    </Modal>
  );
}

const statusTone = (status: string) =>
  /^(ok|sent|delivered|success)/i.test(status)
    ? 'success'
    : /pending/i.test(status)
      ? 'neutral'
      : 'error';

export function Webhooks() {
  const query = useApi<{ events: string[]; items: Hook[] }>('/webhooks');
  const [form, setForm] = useState<{ hook?: Hook } | null>(null);
  const [log, setLog] = useState<Hook | null>(null);
  const [deleting, setDeleting] = useState<Hook | null>(null);
  const test = useAction((id: string) => send('POST', `/webhooks/${id}/test`), {
    success: 'Test message is on its way.',
  });
  const toggle = useAction((hook: Hook) =>
    send('PATCH', `/webhooks/${hook.id}`, { active: !hook.active }),
  );
  const remove = useAction((id: string) => send('DELETE', `/webhooks/${id}`), {
    success: 'Webhook deleted.',
    onSuccess: () => setDeleting(null),
  });
  return (
    <Load query={query}>
      {({ events, items }) => (
        <>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm text-neutral-600">
              Tell your own systems about replies and sent emails.
            </span>
            <Button onClick={() => setForm({})}>
              <Plus size={15} aria-hidden /> Add Webhook
            </Button>
          </div>
          {items.length ? (
            <ul className="divide-y divide-line/40 border-y border-line/40">
              {items.map((hook) => (
                <li key={hook.id} className="flex items-center gap-3 py-3.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <b className="block truncate font-semibold">{hook.url}</b>
                    <span className="block truncate text-xs text-neutral-600">
                      {hook.events.join(', ')}
                    </span>
                  </span>
                  {hook.lastStatus && (
                    <Badge tone={statusTone(hook.lastStatus)}>Last: {hook.lastStatus}</Badge>
                  )}
                  <Badge tone={hook.active ? 'success' : 'warning'}>
                    {hook.active ? 'Active' : 'Paused'}
                  </Badge>
                  <Menu
                    trigger={
                      <IconButton label={`Actions for ${hook.url}`}>
                        <Ellipsis size={16} />
                      </IconButton>
                    }
                    items={[
                      { label: 'Edit', onSelect: () => setForm({ hook }) },
                      { label: 'Send test', onSelect: () => test.mutate(hook.id) },
                      { label: 'Last deliveries', onSelect: () => setLog(hook) },
                      {
                        label: hook.active ? 'Pause' : 'Activate',
                        onSelect: () => toggle.mutate(hook),
                      },
                      { label: 'Delete', danger: true, onSelect: () => setDeleting(hook) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No webhooks yet" text="Add a URL that gets a message for each event." />
          )}
          {form && <HookForm {...form} events={events} onClose={() => setForm(null)} />}
          {log && <Deliveries hook={log} onClose={() => setLog(null)} />}
          <Confirm
            open={deleting !== null}
            onClose={() => setDeleting(null)}
            onConfirm={() => deleting && remove.mutate(deleting.id)}
            busy={remove.isPending}
            title="Delete this webhook?"
            message={deleting?.url ?? ''}
            action="Delete"
          />
        </>
      )}
    </Load>
  );
}
