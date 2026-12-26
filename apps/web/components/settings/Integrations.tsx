'use client';
import { Sparkles, Webhook } from 'lucide-react';
import { FaHubspot } from 'react-icons/fa6';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { FaSlack } from 'react-icons/fa6';
import { toast } from 'sonner';
import { API, request } from '@/lib/api';
import { send, useAction, useApi } from '@/lib/query';
import { redirectError } from '@/lib/redirectErrors';
import { useApp } from '../AppProvider';
import type { AiState } from '../campaign/SequenceStep';
import { Modal } from '../ui/overlay';
import { Badge, Button, buttonClass, Card, Field, Input, PillTabs, Switch } from '../ui/primitives';
import { ApiKeys } from './ApiKeys';
import { Webhooks } from './Webhooks';

function App({
  icon,
  title,
  text,
  state,
  children,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  state?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Card className="flex min-h-48 flex-col p-5">
      <div className="mb-2 flex items-center gap-2.5">
        {icon}
        <h3 className="font-semibold">{title}</h3>
        <span className="ml-auto">{state}</span>
      </div>
      <p className="mb-4 flex-1 text-sm text-neutral-600">{text}</p>
      <div className="flex justify-end">{children}</div>
    </Card>
  );
}

function SlackApp() {
  const { user, reloadUser } = useApp();
  const slack = user.slackConnection;
  const disconnect = useAction(() => request('/auth/slack', { method: 'DELETE' }), {
    success: 'Slack disconnected. Alerts are paused.',
    onSuccess: () => void reloadUser(),
  });
  return (
    <App
      icon={<FaSlack size={20} aria-hidden />}
      title="Slack"
      text={
        slack
          ? `Alerts go to ${slack.channelName ?? slack.teamName ?? 'your channel'}.`
          : 'Get a real Slack message at the moment when an account reaches its hourly limit.'
      }
      state={slack && <Badge tone="success">Connected</Badge>}
    >
      {slack ? (
        <Button variant="soft" busy={disconnect.isPending} onClick={() => disconnect.mutate()}>
          Disconnect
        </Button>
      ) : (
        <a href={`${API}/auth/slack`} className={buttonClass()}>
          Connect Slack
        </a>
      )}
    </App>
  );
}

/** The workspace's own Gemini key. It goes to the server once and never comes back. */
function GeminiApp() {
  const state = useApi<AiState>('/ai');
  const ai = state.data;
  const [open, setOpen] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const router = useRouter();
  const save = useAction(
    () => send<{ limited: boolean }>('PUT', '/ai/key', { apiKey: apiKey.trim() }),
    {
      success: ({ limited }) =>
        limited
          ? 'The key is correct and saved, but its limit at Google is used up now. AI works when Google allows more.'
          : 'Key saved. AI is on.',
      onSuccess: () => {
        setApiKey('');
        setOpen(false);
        // The person wants to use AI now, so show what it can do.
        router.push('/ai');
      },
    },
  );
  const remove = useAction(() => send('DELETE', '/ai/key'), {
    success: 'Key removed.',
    onSuccess: () => void state.refetch(),
  });
  const text = !ai
    ? 'Writes drafts, variants, website summaries and AI columns. You review each one.'
    : ai.source === 'workspace'
      ? `Uses this workspace's own Gemini key, added ${new Date(ai.keySetAt!).toLocaleDateString()}. The key is stored encrypted and is never shown again.`
      : ai.source === 'server'
        ? 'Uses the server key. Add your own key to use your own Gemini account.'
        : 'Off in this workspace. Add a Gemini key to turn on the AI agents, drafts, answers and AI columns. Each workspace has its own key.';
  return (
    <App
      icon={<Sparkles size={20} aria-hidden />}
      title="Google Gemini"
      text={text}
      state={
        ai && <Badge tone={ai.enabled ? 'success' : 'neutral'}>{ai.enabled ? 'On' : 'Off'}</Badge>
      }
    >
      <div className="flex gap-2">
        {ai?.enabled && (
          <Link href="/ai" className={buttonClass()}>
            Use AI
          </Link>
        )}
        {ai?.source === 'workspace' && (
          <Button variant="soft" busy={remove.isPending} onClick={() => remove.mutate()}>
            Remove Key
          </Button>
        )}
        <Button variant="soft" onClick={() => setOpen(true)}>
          {ai?.source === 'workspace' ? 'Replace Key' : 'Add Your Key'}
        </Button>
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Your Gemini key"
        description="SupMail checks the key with Gemini, then stores it encrypted for this workspace. Admins and owners can change it."
        footer={
          <Button
            busy={save.isPending}
            disabled={apiKey.trim().length < 20}
            onClick={() => save.mutate()}
          >
            Check and Save
          </Button>
        }
      >
        <Field label="API key" hint="From aistudio.google.com › API keys">
          <Input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
          />
        </Field>
      </Modal>
    </App>
  );
}

interface HubspotState {
  connection: { portalId: number | null; syncInterested: boolean; connectedAt: string } | null;
  synced: { pending: number; done: number; failed: number };
  failed: Array<{ id: string; error: string | null; lead: { email: string } }>;
}

/** E11: the workspace's own HubSpot private app. Interested leads become contacts. */
function HubspotApp() {
  const state = useApi<HubspotState>('/hubspot');
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  const connect = useAction(() => send('PUT', '/hubspot', { token: token.trim() }), {
    success: 'HubSpot connected.',
    onSuccess: () => {
      setToken('');
      setOpen(false);
    },
  });
  const toggle = useAction((on: boolean) => send('PATCH', '/hubspot', { syncInterested: on }));
  const sync = useAction(() => send<{ queued: number }>('POST', '/hubspot/sync', {}), {
    success: ({ queued }) =>
      queued
        ? `${queued} interested leads are on their way to HubSpot.`
        : 'No interested leads yet.',
  });
  const disconnect = useAction(() => send('DELETE', '/hubspot'), {
    success: 'HubSpot disconnected.',
  });
  const data = state.data;
  const connection = data?.connection;
  const text = connection
    ? `Portal ${connection.portalId ?? '—'}. ${data.synced.done} sent, ${data.synced.pending} waiting, ${data.synced.failed} failed.${
        data.failed[0] ? ` Last error: ${data.failed[0].error}` : ''
      }`
    : 'Send interested leads to HubSpot as contacts, matched by email. Uses your own private app token.';
  return (
    <App
      icon={<FaHubspot size={20} aria-hidden />}
      title="HubSpot"
      text={text}
      state={connection && <Badge tone="success">Connected</Badge>}
    >
      {connection ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <label className="mr-auto flex items-center gap-2 text-sm">
            <Switch
              label="Send interested leads automatically"
              checked={connection.syncInterested}
              disabled={toggle.isPending}
              onChange={(on) => toggle.mutate(on)}
            />
            Automatic
          </label>
          <Button variant="soft" busy={sync.isPending} onClick={() => sync.mutate()}>
            Sync Now
          </Button>
          <Button variant="soft" busy={disconnect.isPending} onClick={() => disconnect.mutate()}>
            Disconnect
          </Button>
        </div>
      ) : (
        <Button variant="soft" onClick={() => setOpen(true)}>
          Connect
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Connect HubSpot"
        description="In HubSpot, create a private app (Settings › Integrations › Private apps) with the scopes crm.objects.contacts.read and crm.objects.contacts.write, then paste its access token. SupMail checks it with HubSpot and stores it encrypted."
        footer={
          <Button
            busy={connect.isPending}
            disabled={token.trim().length < 20}
            onClick={() => connect.mutate()}
          >
            Check and Connect
          </Button>
        }
      >
        <Field label="Private app access token">
          <Input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
        </Field>
      </Modal>
    </App>
  );
}

export function Integrations() {
  const [tab, setTab] = useState<'apps' | 'webhooks' | 'keys'>('apps');
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const connected = params.get('slack') === 'connected';
  const failed = redirectError(params.get('slack_error'));
  // Slack sends the user back here with the result in the address.
  useEffect(() => {
    if (!connected && !failed) return;
    if (connected) toast.success('Slack connected.', { id: 'slack' });
    else toast.error(failed, { id: 'slack' });
    router.replace(path);
  }, [connected, failed, path, router]);
  return (
    <>
      <PillTabs
        label="Apps, webhooks or API keys"
        className="mb-5 w-fit"
        value={tab}
        onChange={setTab}
        items={[
          { value: 'apps', label: 'Apps' },
          { value: 'webhooks', label: 'Webhooks' },
          { value: 'keys', label: 'API Keys' },
        ]}
      />
      {tab === 'webhooks' ? (
        <Webhooks />
      ) : tab === 'keys' ? (
        <ApiKeys />
      ) : (
        <>
          <h2 className="text-base font-semibold">Integrate With Popular Apps</h2>
          <p className="mt-1 mb-4 border-b border-line/70 pb-3 text-sm text-neutral-600">
            Connect the tools that you use every day.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <SlackApp />
            <App
              icon={<Webhook size={20} aria-hidden />}
              title="Zapier, n8n, Make, Pabbly"
              text="These tools receive SupMail events by webhook and act through the API with a key. The automation guide shows each one."
            >
              <Button variant="soft" onClick={() => setTab('webhooks')}>
                Add Webhook
              </Button>
            </App>
            <GeminiApp />
            <HubspotApp />
          </div>
        </>
      )}
    </>
  );
}
