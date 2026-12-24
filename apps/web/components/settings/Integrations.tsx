'use client';
import { Sparkles, Webhook } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { FaSlack } from 'react-icons/fa6';
import { toast } from 'sonner';
import { API, request } from '@/lib/api';
import { useAction, useApi } from '@/lib/query';
import { useApp } from '../AppProvider';
import { Badge, Button, buttonClass, Card, PillTabs } from '../ui/primitives';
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

export function Integrations() {
  const [tab, setTab] = useState<'apps' | 'webhooks' | 'keys'>('apps');
  const ai = useApi<{ enabled: boolean }>('/ai').data?.enabled;
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const connected = params.get('slack') === 'connected';
  const failed = params.get('slack_error');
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
              text="These tools can receive a webhook. Paste their webhook URL here and choose the events."
            >
              <Button variant="soft" onClick={() => setTab('webhooks')}>
                Add Webhook
              </Button>
            </App>
            <App
              icon={<Sparkles size={20} aria-hidden />}
              title="Claude"
              text="Writes drafts for sequences and replies. You review each draft. The server needs an API key in ANTHROPIC_API_KEY."
              state={
                ai !== undefined && (
                  <Badge tone={ai ? 'success' : 'neutral'}>{ai ? 'On' : 'Off'}</Badge>
                )
              }
            />
          </div>
        </>
      )}
    </>
  );
}
