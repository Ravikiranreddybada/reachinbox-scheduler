'use client';
import { AtSign, CircleCheck, Ellipsis, Plus, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { motion } from 'motion/react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FcGoogle } from 'react-icons/fc';
import { PiMicrosoftOutlookLogoFill } from 'react-icons/pi';
import { toast } from 'sonner';
import { API } from '@/lib/api';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/dates';
import { download } from '@/lib/leadCsv';
import type { List, Sender } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Bar, Frame, Tile, Wire } from '../art';
import { Page } from '../shell/Page';
import { Empty, Intro, Load } from '../ui/feedback';
import { Confirm, Menu, Modal } from '../ui/overlay';
import { Badge, Button, Card, IconButton, SearchInput } from '../ui/primitives';
import { DomainHealthDialog, LimitForm, TrackingDomainForm } from './AccountDialogs';
import { AccountForm, type Provider } from './AccountForm';
import { ACCOUNT_CSV, readAccounts } from './csv';

const HEADERS = [
  'Account',
  'Campaign Emails Sent',
  'Bounced Today',
  'Health Score',
  'Replies',
  'Status',
];

const Art = () => (
  <Frame>
    <div className="flex w-full items-center gap-3">
      <div className="space-y-2">
        {['Google', 'Outlook', 'Custom'].map((name) => (
          <Tile key={name} className="w-28 py-2">
            {name}
          </Tile>
        ))}
      </div>
      <Wire />
      <Tile className="w-44 animate-float space-y-3">
        <b className="block">Email Accounts</b>
        {[1, 2, 3].map((row) => (
          <span key={row} className="flex items-center gap-2">
            <Bar className="flex-1" />
            <CircleCheck size={13} className="text-success-600" />
          </span>
        ))}
      </Tile>
    </div>
  </Frame>
);

const METHODS: Array<{ id: Provider; title: string; text: string; Icon: typeof AtSign }> = [
  {
    id: 'google',
    title: 'Google',
    text: 'Gmail or Workspace, with an App Password',
    Icon: FcGoogle as never,
  },
  {
    id: 'outlook',
    title: 'Microsoft Outlook',
    text: 'Office 365, Live, Hotmail',
    Icon: PiMicrosoftOutlookLogoFill as never,
  },
  { id: 'custom', title: 'IMAP / SMTP', text: 'Any other mail provider', Icon: AtSign },
];

function Connect({ onPick, onDone }: { onPick: (provider: Provider) => void; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<string[]>([]);
  const upload = useAction(
    async (file: File) => {
      const accounts = await readAccounts(file);
      if (!accounts.length) throw new Error('This file has no accounts.');
      const failed: string[] = [];
      // One by one: each login is checked at the mail server.
      for (const account of accounts) {
        await send('POST', '/senders', account).catch((error: Error) =>
          failed.push(`${account.email}: ${error.message}`),
        );
      }
      return { added: accounts.length - failed.length, failed };
    },
    {
      onSuccess: ({ added, failed }) => {
        if (added) toast.success(`${added} accounts connected.`);
        setResult(failed);
        if (!failed.length) onDone();
      },
    },
  );
  return (
    <>
      <button
        type="button"
        disabled={upload.isPending}
        onClick={() => input.current?.click()}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          if (file) upload.mutate(file);
        }}
        className="flex h-40 w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-neutral-400 transition-colors hover:border-primary-500 hover:bg-primary-50 disabled:opacity-60"
      >
        <Upload size={20} className="mb-2" aria-hidden />
        <b className="font-semibold">
          {upload.isPending ? 'Checking each login' : 'Click To Upload'}
        </b>
        <span className="text-xs text-neutral-500">or drag and drop CSV file</span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        aria-label="Choose a CSV file of accounts"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) upload.mutate(file);
          event.target.value = '';
        }}
      />
      <button
        type="button"
        className="mt-2 mb-5 ml-auto block text-primary-600 hover:underline"
        onClick={() => download('email-accounts.csv', ACCOUNT_CSV)}
      >
        Download Template
      </button>
      {result.length > 0 && (
        <ul
          role="alert"
          className="mb-5 space-y-1 rounded-xl bg-error-50 p-3 text-xs text-error-600"
        >
          {result.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {METHODS.map(({ id, title, text, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onPick(id)}
            className="flex items-center gap-3 rounded-xl bg-panel p-3.5 text-left transition-colors hover:bg-neutral-200"
          >
            <Icon size={20} className="shrink-0 text-primary-600" aria-hidden />
            <span>
              <b className="block font-semibold">{title}</b>
              <span className="text-xs text-neutral-600">{text}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

const healthTone = (value: number) =>
  value >= 97 ? 'text-success-600' : value >= 90 ? 'text-warning-600' : 'text-error-600';

function AccountRow({
  sender,
  onEdit,
  onLimit,
  onHealth,
  onTracking,
  onDelete,
}: {
  sender: Sender;
  onEdit: () => void;
  onLimit: () => void;
  onHealth: () => void;
  onTracking: () => void;
  onDelete: () => void;
}) {
  const toggle = useAction(
    () => send('PATCH', `/senders/${sender.id}`, { active: !sender.active }),
    {
      success: sender.active ? 'Account paused.' : 'Account is active.',
    },
  );
  const sync = useAction(() => send<{ imported: number }>('POST', `/senders/${sender.id}/sync`), {
    success: ({ imported }) => `${imported} new emails read.`,
  });
  return (
    <tr className="border-b border-line/40 transition-colors hover:bg-panel">
      <td className="max-w-64 py-4 pr-4 pl-2">
        <b className="block truncate font-semibold">{sender.email}</b>
        <span className="block truncate text-xs text-neutral-500">
          {sender.displayName || 'No sender name'}
          {sender.oauthProvider === 'microsoft'
            ? ' · Microsoft sign-in'
            : !sender.smtpConfigured && ' · shared test server'}
        </span>
      </td>
      <td className="pr-4 tabular-nums">
        {sender.sentToday}
        <span className="text-neutral-500">
          {sender.todayLimit ? ` / ${sender.todayLimit}` : ''} today
        </span>
        {sender.todayLimit !== sender.dailyLimit && (
          <span className="block text-xs text-neutral-500">
            Slow start, up to {sender.dailyLimit}
          </span>
        )}
      </td>
      <td className="pr-4 tabular-nums">{sender.bouncedToday}</td>
      <td className="pr-4 tabular-nums">
        {sender.health === null ? (
          <span className="text-neutral-500">No data</span>
        ) : (
          <b className={cn('font-semibold', healthTone(sender.health))}>{sender.health}%</b>
        )}
      </td>
      <td className="max-w-52 pr-4 text-xs">
        {sender.imapError ? (
          <span className="block truncate text-error-600" title={sender.imapError}>
            {sender.imapError}
          </span>
        ) : sender.imapHost ? (
          <span className="text-neutral-600">
            {sender.imapSyncedAt ? `Read ${ago(sender.imapSyncedAt)}` : 'Connected'}
          </span>
        ) : (
          <span className="text-neutral-500">Not connected</span>
        )}
      </td>
      <td className="pr-4">
        <Badge tone={sender.active ? 'success' : 'warning'}>
          {sender.active ? 'Active' : 'Paused'}
        </Badge>
      </td>
      <td className="pr-2">
        <span className="flex justify-end">
          {sender.imapHost && (
            <IconButton
              label={`Read replies of ${sender.email} now`}
              disabled={sync.isPending}
              onClick={() => sync.mutate()}
            >
              <RefreshCw size={15} className={cn(sync.isPending && 'animate-spin')} />
            </IconButton>
          )}
          <Menu
            trigger={
              <IconButton label={`Actions for ${sender.email}`}>
                <Ellipsis size={16} />
              </IconButton>
            }
            items={[
              { label: 'Edit connection', onSelect: onEdit },
              { label: 'Daily limit and slow start', onSelect: onLimit },
              { label: 'Check domain records', onSelect: onHealth },
              { label: 'Tracking domain', onSelect: onTracking },
              { label: sender.active ? 'Pause' : 'Activate', onSelect: () => toggle.mutate() },
              { label: 'Delete', danger: true, onSelect: onDelete },
            ]}
          />
        </span>
      </td>
    </tr>
  );
}

export function AccountsScreen() {
  const query = useApi<List<Sender> & { microsoft: boolean }>('/senders');
  const microsoft = query.data?.microsoft ?? false;
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const connected = params.get('connected');
  const failed = params.get('connect_error');
  // Microsoft sends the user back here with the result in the address.
  useEffect(() => {
    if (!connected && !failed) return;
    if (connected) toast.success(`${connected} connected.`, { id: 'microsoft' });
    else toast.error(failed, { id: 'microsoft' });
    router.replace(path);
  }, [connected, failed, path, router]);
  const [search, setSearch] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [form, setForm] = useState<{ provider: Provider; sender?: Sender } | null>(null);
  const [limiting, setLimiting] = useState<Sender | null>(null);
  const [checking, setChecking] = useState<Sender | null>(null);
  const [tracking, setTracking] = useState<Sender | null>(null);
  const [deleting, setDeleting] = useState<Sender | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/senders/${id}`), {
    success: 'Account deleted.',
    onSuccess: () => setDeleting(null),
  });
  const pick = (provider: Provider) => {
    if (provider === 'outlook' && microsoft) {
      window.location.assign(`${API}/auth/microsoft`);
      return;
    }
    setConnecting(false);
    setForm({ provider });
  };
  return (
    <Page
      title="Email Accounts"
      help={[
        'Connect a mailbox with SMTP (send) and IMAP (read replies).',
        'Set a daily limit for each account.',
        'Choose the accounts in the options of a campaign.',
      ]}
    >
      <Load query={query}>
        {({ items }) => {
          if (!items.length) {
            return (
              <Intro
                art={<Art />}
                title="Connect email accounts"
                text="Add the accounts that send your emails, and manage all replies in one place."
                action={<Button onClick={() => setConnecting(true)}>Connect Email Accounts</Button>}
                pill="Free, with no limit on accounts"
                benefits={[
                  'Google and Microsoft app passwords',
                  'Any other provider with SMTP and IMAP',
                  'Many accounts at once with a CSV file',
                  'Passwords are stored encrypted',
                ]}
              />
            );
          }
          const shown = items.filter((sender) =>
            `${sender.email} ${sender.displayName ?? ''}`
              .toLowerCase()
              .includes(search.trim().toLowerCase()),
          );
          return (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <SearchInput value={search} onChange={setSearch} placeholder="Search accounts" />
                <span className="text-neutral-600">{items.length} accounts</span>
                <Button className="ml-auto" onClick={() => setConnecting(true)}>
                  <Plus size={16} aria-hidden /> Add New
                </Button>
              </div>
              {shown.length ? (
                <div className="relative overflow-x-auto">
                  <table className="w-full min-w-4xl text-left text-sm">
                    <thead className="border-b border-line/70 text-xs text-neutral-600">
                      <tr>
                        {HEADERS.map((label) => (
                          <th key={label} className="py-3 pr-4 font-semibold first:pl-2">
                            {label}
                          </th>
                        ))}
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((sender) => (
                        <AccountRow
                          key={sender.id}
                          sender={sender}
                          onEdit={() => setForm({ provider: 'custom', sender })}
                          onLimit={() => setLimiting(sender)}
                          onHealth={() => setChecking(sender)}
                          onTracking={() => setTracking(sender)}
                          onDelete={() => setDeleting(sender)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="No account matches" />
              )}
              <Card className="mt-6 flex items-start gap-3 p-4 text-xs text-neutral-600">
                <ShieldCheck size={16} className="shrink-0" aria-hidden />
                Health Score is the share of emails in the last 30 days that did not bounce.
              </Card>
            </motion.div>
          );
        }}
      </Load>
      <Modal
        open={connecting}
        onClose={() => setConnecting(false)}
        title="Connect Accounts"
        className="max-w-xl"
      >
        <Connect onPick={pick} onDone={() => setConnecting(false)} />
      </Modal>
      {form && <AccountForm {...form} onClose={() => setForm(null)} />}
      {limiting && <LimitForm sender={limiting} onClose={() => setLimiting(null)} />}
      {checking && <DomainHealthDialog sender={checking} onClose={() => setChecking(null)} />}
      {tracking && <TrackingDomainForm sender={tracking} onClose={() => setTracking(null)} />}
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete ${deleting?.email ?? ''}?`}
        message="An account that already sent emails cannot be deleted. Pause it instead."
        action="Delete"
      />
    </Page>
  );
}
