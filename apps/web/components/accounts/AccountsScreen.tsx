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
import { countOf, EMAIL_RE } from '@/lib/format';
import { redirectError } from '@/lib/redirectErrors';
import { Bar, Frame, Tile, Wire } from '../art';
import { Page } from '../shell/Page';
import { Empty, Intro, Load } from '../ui/feedback';
import { Confirm, Menu, Modal } from '../ui/overlay';
import { Badge, Button, Card, Checkbox, IconButton, SearchInput } from '../ui/primitives';
import {
  BulkValueForm,
  DomainHealthDialog,
  HealthDialog,
  healthTone,
  IncidentsDialog,
  LimitForm,
  ReplyToForm,
  TagsForm,
  TrackingDomainForm,
} from './AccountDialogs';
import { AccountForm, type Provider } from './AccountForm';
import { ACCOUNT_CSV, readAccounts } from './csv';

interface BulkResult {
  done: number;
  failed: number;
  results: Array<{ id: string; ok: boolean; error?: string }>;
}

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

type Method = { id: Provider | 'google-oauth'; title: string; text: string; Icon: typeof AtSign };

/** Google sign-in when the server has a Google OAuth client; an app password always works. */
const methods = (google: boolean): Method[] => [
  ...(google
    ? [
        {
          id: 'google-oauth' as const,
          title: 'Google',
          text: 'Gmail or Workspace, with Google sign-in',
          Icon: FcGoogle as never,
        },
      ]
    : []),
  {
    id: 'google',
    title: google ? 'Google App Password' : 'Google',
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

function Connect({
  google,
  onPick,
  onDone,
}: {
  google: boolean;
  onPick: (provider: Method['id']) => void;
  onDone: () => void;
}) {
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
        if (added) toast.success(`${countOf(added, 'account')} added.`);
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
        {methods(google).map(({ id, title, text, Icon }) => (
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

type Dialog = 'limit' | 'dns' | 'tracking' | 'replyTo' | 'health' | 'incidents' | 'tags';

function AccountRow({
  sender,
  selected,
  onSelect,
  onEdit,
  onOpen,
  onDelete,
}: {
  sender: Sender;
  selected: boolean;
  onSelect: (value: boolean) => void;
  onEdit: () => void;
  onOpen: (dialog: Dialog) => void;
  onDelete: () => void;
}) {
  const connected = sender.smtpConfigured || Boolean(sender.oauthProvider);
  const toggle = useAction(
    () => send('PATCH', `/senders/${sender.id}`, { active: !sender.active }),
    {
      success: sender.active ? 'Account paused.' : 'Account resumed.',
    },
  );
  const sync = useAction(() => send<{ imported: number }>('POST', `/senders/${sender.id}/sync`), {
    success: ({ imported }) => `${imported} new emails read.`,
  });
  return (
    <tr className="border-b border-line/40 transition-colors hover:bg-panel">
      <td className="w-8 pl-2">
        <Checkbox label={`Select ${sender.email}`} checked={selected} onChange={onSelect} />
      </td>
      <td className="max-w-64 py-4 pr-4">
        <b className="block truncate font-semibold">{sender.email}</b>
        <span className="block truncate text-xs text-neutral-500">
          {sender.displayName || 'No sender name'}
          {sender.oauthProvider === 'microsoft'
            ? ' · Microsoft sign-in'
            : sender.oauthProvider === 'google'
              ? ' · Google sign-in'
              : !sender.smtpConfigured && ' · shared test server'}
        </span>
        {sender.tags.length > 0 && (
          <span className="mt-1 flex flex-wrap gap-1">
            {sender.tags.map((tag) => (
              <Badge key={tag}>{tag}</Badge>
            ))}
          </span>
        )}
        {sender.replyTo && (
          <span className="block truncate text-xs text-neutral-500">
            Replies go to {sender.replyTo}
          </span>
        )}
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
        <button
          type="button"
          className="text-left hover:underline"
          aria-label={`Health score parts of ${sender.email}`}
          onClick={() => onOpen('health')}
        >
          {sender.health === null ? (
            <span className="text-neutral-500">Too few emails</span>
          ) : (
            <b className={cn('font-semibold', healthTone(sender.health))}>{sender.health}</b>
          )}
        </button>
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
      <td className="max-w-56 pr-4">
        <Badge
          tone={sender.active && connected ? 'success' : sender.quarantinedAt ? 'error' : 'warning'}
        >
          {!sender.active
            ? sender.quarantinedAt
              ? 'Paused by SupMail'
              : 'Paused'
            : connected
              ? 'Active'
              : 'Not connected'}
        </Badge>
        {sender.quarantineReason && (
          <span className="mt-1 block text-xs text-error-600">{sender.quarantineReason}</span>
        )}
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
              { label: 'Daily limit and slow start', onSelect: () => onOpen('limit') },
              { label: 'Tags', onSelect: () => onOpen('tags') },
              { label: 'Health score', onSelect: () => onOpen('health') },
              { label: 'Incident timeline', onSelect: () => onOpen('incidents') },
              { label: 'Domain records and score', onSelect: () => onOpen('dns') },
              { label: 'Tracking domain', onSelect: () => onOpen('tracking') },
              { label: 'Reply-to address', onSelect: () => onOpen('replyTo') },
              { label: sender.active ? 'Pause' : 'Resume', onSelect: () => toggle.mutate() },
              { label: 'Delete', danger: true, onSelect: onDelete },
            ]}
          />
        </span>
      </td>
    </tr>
  );
}

export function AccountsScreen() {
  const query = useApi<List<Sender> & { microsoft: boolean; google: boolean }>('/senders');
  const microsoft = query.data?.microsoft ?? false;
  const google = query.data?.google ?? false;
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  // Only an address is shown here, never other text from the address bar.
  const address = params.get('connected') ?? '';
  const connected = EMAIL_RE.test(address) ? address : '';
  const failed = redirectError(params.get('connect_error'));
  const stillPaused = params.get('still_paused');
  // Google and Microsoft send the user back here with the result in the address.
  useEffect(() => {
    if (!connected && !failed) return;
    if (connected) {
      toast.success(
        stillPaused
          ? `${connected} connected. SupMail paused it earlier, so resume it in the list when you are ready.`
          : `${connected} connected.`,
        { id: 'oauth' },
      );
    } else toast.error(failed, { id: 'oauth' });
    router.replace(path);
  }, [connected, failed, stillPaused, path, router]);
  const [search, setSearch] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [form, setForm] = useState<{ provider: Provider; sender?: Sender } | null>(null);
  const [open, setOpen] = useState<{ dialog: Dialog; sender: Sender } | null>(null);
  const [deleting, setDeleting] = useState<Sender | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [bulkValue, setBulkValue] = useState<'limit' | 'tag' | 'untag' | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const remove = useAction((id: string) => send('DELETE', `/senders/${id}`), {
    success: 'Account deleted.',
    onSuccess: () => setDeleting(null),
  });
  const bulk = useAction(
    (body: { action: string; dailyLimit?: number | null; tag?: string }) =>
      send<BulkResult>('POST', '/senders/bulk', { ...body, ids: selected }),
    {
      onSuccess: (result) => {
        setBulkValue(null);
        setBulkDeleting(false);
        // The refused ones stay selected, so the next try needs no new clicks.
        setSelected(result.results.filter((row) => !row.ok).map((row) => row.id));
        if (result.done)
          toast.success(`${result.done} ${result.done === 1 ? 'account' : 'accounts'} changed.`);
        if (result.failed) {
          const reason = result.results.find((row) => !row.ok)?.error ?? '';
          toast.error(`${result.failed} not changed, still selected. ${reason}`);
        }
      },
    },
  );
  const pick = (provider: Method['id']) => {
    if (provider === 'google-oauth') {
      window.location.assign(`${API}/auth/google-mailbox`);
      return;
    }
    if (provider === 'outlook' && microsoft) {
      window.location.assign(`${API}/auth/microsoft`);
      return;
    }
    setConnecting(false);
    setForm({ provider });
  };
  const close = () => setOpen(null);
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
                  'Google and Microsoft sign-in, or app passwords',
                  'Any other provider with SMTP and IMAP',
                  'Many accounts at once with a CSV file',
                  'Passwords are stored encrypted',
                ]}
              />
            );
          }
          const allTags = [...new Set(items.flatMap((sender) => sender.tags))].sort();
          const shown = items.filter(
            (sender) =>
              (!tagFilter || sender.tags.includes(tagFilter)) &&
              `${sender.email} ${sender.displayName ?? ''}`
                .toLowerCase()
                .includes(search.trim().toLowerCase()),
          );
          const allShown =
            shown.length > 0 && shown.every((sender) => selected.includes(sender.id));
          return (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <SearchInput value={search} onChange={setSearch} placeholder="Search accounts" />
                <span className="text-neutral-600">{countOf(items.length, 'account')}</span>
                <Button className="ml-auto" onClick={() => setConnecting(true)}>
                  <Plus size={16} aria-hidden /> Add New
                </Button>
              </div>
              {allTags.length > 0 && (
                <div
                  className="mb-3 flex flex-wrap items-center gap-1.5 text-xs"
                  role="group"
                  aria-label="Filter by tag"
                >
                  {[null, ...allTags].map((tag) => (
                    <button
                      key={tag ?? 'all'}
                      type="button"
                      aria-pressed={tagFilter === tag}
                      onClick={() => setTagFilter(tag)}
                      className={cn(
                        'rounded-full px-2.5 py-1 font-medium',
                        tagFilter === tag
                          ? 'bg-primary-100 text-primary-700'
                          : 'bg-panel hover:bg-neutral-200',
                      )}
                    >
                      {tag ?? 'All tags'}
                    </button>
                  ))}
                </div>
              )}
              {selected.length > 0 && (
                <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-panel px-3 py-2 text-sm">
                  {selected.length} selected
                  <Button
                    size="sm"
                    variant="soft"
                    busy={bulk.isPending}
                    onClick={() => bulk.mutate({ action: 'pause' })}
                  >
                    Pause
                  </Button>
                  <Button
                    size="sm"
                    variant="soft"
                    busy={bulk.isPending}
                    onClick={() => bulk.mutate({ action: 'resume' })}
                  >
                    Resume
                  </Button>
                  <Button size="sm" variant="soft" onClick={() => setBulkValue('limit')}>
                    Daily Limit
                  </Button>
                  <Button size="sm" variant="soft" onClick={() => setBulkValue('tag')}>
                    Add Tag
                  </Button>
                  <Button size="sm" variant="soft" onClick={() => setBulkValue('untag')}>
                    Remove Tag
                  </Button>
                  <Button size="sm" variant="soft" onClick={() => setBulkDeleting(true)}>
                    Delete
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    onClick={() => setSelected([])}
                  >
                    Clear
                  </Button>
                </div>
              )}
              {shown.length ? (
                <div className="relative overflow-x-auto">
                  <table className="w-full min-w-4xl text-left text-sm">
                    <thead className="border-b border-line/70 text-xs text-neutral-600">
                      <tr>
                        <th className="w-8 pl-2">
                          <Checkbox
                            label="Select all shown accounts"
                            checked={allShown}
                            onChange={(on) =>
                              setSelected(
                                on
                                  ? [...new Set([...selected, ...shown.map((sender) => sender.id)])]
                                  : selected.filter(
                                      (id) => !shown.some((sender) => sender.id === id),
                                    ),
                              )
                            }
                          />
                        </th>
                        {HEADERS.map((label) => (
                          <th key={label} className="py-3 pr-4 font-semibold">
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
                          selected={selected.includes(sender.id)}
                          onSelect={(on) =>
                            setSelected(
                              on
                                ? [...selected, sender.id]
                                : selected.filter((id) => id !== sender.id),
                            )
                          }
                          onEdit={() => setForm({ provider: 'custom', sender })}
                          onOpen={(dialog) => setOpen({ dialog, sender })}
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
                Health Score starts at 100 and loses points for bounces, send errors, spam reports,
                no replies and failed reading of replies, all measured over the last 30 days. Click
                a score to see each part. SupMail pauses an account by itself after repeated send
                failures or a bounce spike, and only you can resume it.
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
        <Connect google={google} onPick={pick} onDone={() => setConnecting(false)} />
      </Modal>
      {form && <AccountForm {...form} onClose={() => setForm(null)} />}
      {open?.dialog === 'limit' && <LimitForm sender={open.sender} onClose={close} />}
      {open?.dialog === 'dns' && <DomainHealthDialog sender={open.sender} onClose={close} />}
      {open?.dialog === 'tracking' && <TrackingDomainForm sender={open.sender} onClose={close} />}
      {open?.dialog === 'health' && <HealthDialog sender={open.sender} onClose={close} />}
      {open?.dialog === 'incidents' && <IncidentsDialog sender={open.sender} onClose={close} />}
      {open?.dialog === 'tags' && <TagsForm sender={open.sender} onClose={close} />}
      {open?.dialog === 'replyTo' && (
        <ReplyToForm sender={open.sender} mailboxes={query.data?.items ?? []} onClose={close} />
      )}
      {bulkValue && (
        <BulkValueForm
          kind={bulkValue}
          count={selected.length}
          busy={bulk.isPending}
          onClose={() => setBulkValue(null)}
          onSave={(value) =>
            bulk.mutate(
              bulkValue === 'limit'
                ? {
                    action: 'limit',
                    dailyLimit: value.trim()
                      ? Math.min(10_000, Math.max(1, Math.round(Number(value) || 1)))
                      : null,
                  }
                : { action: bulkValue, tag: value },
            )
          }
        />
      )}
      <Confirm
        open={bulkDeleting}
        onClose={() => setBulkDeleting(false)}
        onConfirm={() => bulk.mutate({ action: 'delete' })}
        busy={bulk.isPending}
        title={`Delete ${selected.length} ${selected.length === 1 ? 'account' : 'accounts'}?`}
        message="Accounts that already sent emails are kept. Pause them instead."
        action="Delete"
      />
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
