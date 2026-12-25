'use client';
import { KeyRound, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { API } from '@/lib/api';
import { ago } from '@/lib/dates';
import type { ApiKey, KeyScope, List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { CopyButton } from '../insights/VisitorsScreen';
import { Empty, Load } from '../ui/feedback';
import { Confirm, Modal } from '../ui/overlay';
import { Badge, Button, Card, IconButton, Input, NativeSelect } from '../ui/primitives';

const SCOPES: Array<{ value: KeyScope; label: string; note: string }> = [
  { value: 'READ', label: 'Read only', note: 'Reads. Changes nothing.' },
  { value: 'WRITE', label: 'Read and write', note: 'Changes data, but sends no email.' },
  {
    value: 'SEND',
    label: 'Read, write and send',
    note: 'Can also launch and resume campaigns, add leads to them and send replies.',
  },
];
const scopeLabel = (scope: KeyScope) => SCOPES.find((item) => item.value === scope)!.label;

/** E03: an MCP client connects to /mcp with a key from this list. */
function McpSetup() {
  const config = JSON.stringify(
    {
      mcpServers: {
        supmail: {
          type: 'http',
          url: `${API}/mcp`,
          headers: { Authorization: 'Bearer ri_…' },
        },
      },
    },
    null,
    2,
  );
  return (
    <Card className="mt-6 p-5">
      <h3 className="font-semibold">MCP Server</h3>
      <p className="mt-1 mb-3 max-w-2xl text-sm text-neutral-600">
        AI agents such as Claude can use SupMail through the Model Context Protocol at{' '}
        <code>{API}/mcp</code>. Each tool is one API call with the key you give it, so a read only
        key can look but not change, and only a key with send rights can send.
      </p>
      <div className="flex items-start gap-2 rounded-xl bg-panel p-3">
        <pre className="min-w-0 flex-1 overflow-x-auto text-xs">{config}</pre>
        <CopyButton text={config} label="Copy the MCP settings" />
      </div>
    </Card>
  );
}

export function ApiKeys() {
  const query = useApi<List<ApiKey>>('/api-keys');
  const [name, setName] = useState('');
  const [scope, setScope] = useState<KeyScope>('READ');
  const [created, setCreated] = useState('');
  const [deleting, setDeleting] = useState<ApiKey | null>(null);
  const create = useAction(
    () => send<{ key: string }>('POST', '/api-keys', { name: name.trim(), scope }),
    {
      onSuccess: ({ key }) => {
        setCreated(key);
        setName('');
      },
    },
  );
  const remove = useAction((id: string) => send('DELETE', `/api-keys/${id}`), {
    success: 'Key deleted.',
    onSuccess: () => setDeleting(null),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) create.mutate();
  };
  return (
    <>
      <h2 className="text-base font-semibold">API Keys</h2>
      <p className="mt-1 mb-4 max-w-2xl text-sm text-neutral-600">
        A key lets your own tools read and change the campaigns, leads, lists, conversations,
        analytics and blocklist of this workspace. It cannot read mailbox passwords or change
        members, and it never has more rights than you. Send it as{' '}
        <code>Authorization: Bearer ri_…</code> to <code>{API}/api</code>.
      </p>
      <form onSubmit={submit} className="mb-1 flex max-w-2xl flex-wrap gap-2">
        <Input
          aria-label="Name of the new key"
          placeholder="Name, for example: CRM import"
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-56 flex-1"
        />
        <NativeSelect
          aria-label="What the key may do"
          className="w-56"
          value={scope}
          onChange={(event) => setScope(event.target.value as KeyScope)}
        >
          {SCOPES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </NativeSelect>
        <Button type="submit" size="lg" busy={create.isPending} disabled={!name.trim()}>
          Create Key
        </Button>
      </form>
      <p className="mb-5 text-xs text-neutral-600">
        {SCOPES.find((item) => item.value === scope)!.note}
      </p>
      <Load query={query}>
        {({ items }) =>
          items.length ? (
            <Card className="divide-y divide-line/40 px-5">
              {items.map((item) => (
                <div key={item.id} className="flex items-center gap-3 py-3.5">
                  <KeyRound size={16} className="shrink-0" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <b className="truncate font-semibold">{item.name}</b>
                      <Badge tone={item.scope === 'SEND' ? 'warning' : 'neutral'}>
                        {scopeLabel(item.scope)}
                      </Badge>
                    </span>
                    <span className="text-xs text-neutral-600">
                      <code>{item.prefix}…</code> ·{' '}
                      {item.lastUsedAt ? `Used ${ago(item.lastUsedAt)}` : 'Not used yet'}
                    </span>
                  </div>
                  <IconButton label={`Delete ${item.name}`} onClick={() => setDeleting(item)}>
                    <Trash2 size={15} />
                  </IconButton>
                </div>
              ))}
            </Card>
          ) : (
            <Empty title="No API keys yet" />
          )
        }
      </Load>
      <McpSetup />
      <Modal
        open={created !== ''}
        onClose={() => setCreated('')}
        title="Copy your key now"
        description="You cannot see it again after you close this window."
        footer={<Button onClick={() => setCreated('')}>Done</Button>}
      >
        <div className="flex items-center gap-2 rounded-xl bg-panel p-3">
          <code className="min-w-0 flex-1 text-xs break-all">{created}</code>
          <CopyButton text={created} label="Copy the key" />
        </div>
      </Modal>
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete ${deleting?.name ?? ''}?`}
        message="Tools that use this key stop working at once."
        action="Delete"
      />
    </>
  );
}
