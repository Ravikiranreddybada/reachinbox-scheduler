'use client';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, Fragment, useState } from 'react';
import { cn } from '@/lib/cn';
import { plainText } from '@/lib/content';
import { ago } from '@/lib/dates';
import type { List, Sender } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Bar, Frame, Tile } from '../art';
import { MailEditor } from '../editor/MailEditor';
import { Page } from '../shell/Page';
import { Empty, Intro, Load } from '../ui/feedback';
import { Confirm, Modal } from '../ui/overlay';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Field,
  IconButton,
  Input,
  SearchInput,
  type Tone,
} from '../ui/primitives';

type FolderName = 'PENDING' | 'INBOX' | 'SPAM' | 'MISSING';
interface Result {
  id: string;
  from: string;
  to: string;
  folder: FolderName;
  status: string;
  checkedAt: string | null;
}
interface Test {
  id: string;
  name: string;
  subject: string;
  createdAt: string;
  results: Result[];
}
const FOLDER: Record<FolderName, { label: string; tone: Tone }> = {
  PENDING: { label: 'Waiting', tone: 'neutral' },
  INBOX: { label: 'Inbox', tone: 'success' },
  SPAM: { label: 'Spam', tone: 'error' },
  MISSING: { label: 'Not found', tone: 'warning' },
};
const count = (test: Test, folder: FolderName) =>
  test.results.filter((row) => row.folder === folder).length;
/** Share of checked emails that are in the inbox. Null while nothing is checked. */
export function inboxRate(results: ReadonlyArray<{ folder: FolderName }>): number | null {
  const checked = results.filter((row) => row.folder !== 'PENDING');
  if (!checked.length) return null;
  return Math.round(
    (checked.filter((row) => row.folder === 'INBOX').length / checked.length) * 100,
  );
}

const Art = () => (
  <Frame>
    <div className="w-full space-y-2.5">
      {(['INBOX', 'INBOX', 'SPAM'] as const).map((folder, index) => (
        <Tile key={index} className="flex animate-float items-center gap-3 py-2.5">
          <Bar className="w-24" /> <Bar className="flex-1" />
          <Badge tone={FOLDER[folder].tone}>{FOLDER[folder].label}</Badge>
        </Tile>
      ))}
    </div>
  </Frame>
);

function Mailboxes({
  label,
  hint,
  items,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  items: Sender[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-semibold">{label}</legend>
      <p className="mb-2 text-xs text-neutral-600">{hint}</p>
      <ul className="max-h-36 space-y-2.5 overflow-y-auto rounded-lg bg-panel p-3">
        {items.map((sender) => (
          <li key={sender.id} className="flex items-center gap-2.5 text-sm">
            <Checkbox
              label={sender.email}
              checked={value.includes(sender.id)}
              onChange={(on) =>
                onChange(on ? [...value, sender.id] : value.filter((id) => id !== sender.id))
              }
            />
            <span className="truncate">{sender.email}</span>
          </li>
        ))}
        {!items.length && <li className="text-sm text-neutral-600">No account is ready.</li>}
      </ul>
    </fieldset>
  );
}

function NewTest({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [senderIds, setSenderIds] = useState<string[]>([]);
  const [seedIds, setSeedIds] = useState<string[]>([]);
  const senders = useApi<List<Sender>>('/senders').data?.items ?? [];
  const seeds = senders.filter((sender) => sender.imapHost);
  const create = useAction(
    () =>
      send<{ emails: number }>('POST', '/placement-tests', {
        name: name.trim(),
        subject: subject.trim(),
        body,
        senderIds,
        seedIds,
      }),
    {
      success: ({ emails }) => `Test started with ${emails} emails.`,
      onSuccess: onClose,
    },
  );
  const ready =
    name.trim() && subject.trim() && plainText(body).trim() && senderIds.length && seedIds.length;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) create.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Create New Test"
      className="max-w-3xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="placement" busy={create.isPending} disabled={!ready}>
            Create Test
          </Button>
        </>
      }
    >
      {!seeds.length && (
        <p className="mb-4 rounded-lg bg-warning-50 p-3 text-sm text-warning-700">
          A test needs a mailbox with IMAP, so the app can look for the email.{' '}
          <Link href="/email-accounts" className="underline">
            Connect one
          </Link>
          .
        </p>
      )}
      <form id="placement" onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Test Name">
            <Input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Field label="Subject">
            <Input
              maxLength={998}
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </Field>
        </div>
        <MailEditor
          value={body}
          onChange={setBody}
          variables={false}
          placeholder="Use the text of the campaign that you want to test."
          onTemplate={(template) => {
            setBody(template.body);
            if (template.subject) setSubject(template.subject);
          }}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Mailboxes
            label="Send from"
            hint="These accounts are tested."
            items={senders.filter((sender) => sender.active)}
            value={senderIds}
            onChange={setSenderIds}
          />
          <Mailboxes
            label="Look in"
            hint="Your own mailboxes that get the test email."
            items={seeds}
            value={seedIds}
            onChange={setSeedIds}
          />
        </div>
      </form>
    </Modal>
  );
}

function Rows({ tests, onDelete }: { tests: Test[]; onDelete: (test: Test) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-2xl text-left text-sm">
        <thead className="border-b border-line/70 text-xs text-neutral-600">
          <tr>
            {['Test Name', 'Inbox Rate', 'Inbox', 'Spam', 'Not Found', 'Waiting', 'Created'].map(
              (header) => (
                <th key={header} className="py-3 pr-4 first:pl-2">
                  {header}
                </th>
              ),
            )}
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {tests.map((test) => {
            const rate = inboxRate(test.results);
            return (
              <Fragment key={test.id}>
                <tr className="border-b border-line/40 hover:bg-panel">
                  <td className="py-3 pr-4 pl-2">
                    <button
                      type="button"
                      aria-expanded={open === test.id}
                      onClick={() => setOpen(open === test.id ? null : test.id)}
                      className="flex items-center gap-2 font-semibold"
                    >
                      <ChevronDown
                        size={14}
                        aria-hidden
                        className={cn('transition-transform', open !== test.id && '-rotate-90')}
                      />
                      {test.name}
                    </button>
                  </td>
                  <td className="pr-4 font-semibold tabular-nums">
                    {rate === null ? '—' : `${rate}%`}
                  </td>
                  {(['INBOX', 'SPAM', 'MISSING', 'PENDING'] as const).map((folder) => (
                    <td key={folder} className="pr-4 tabular-nums">
                      {count(test, folder)}
                    </td>
                  ))}
                  <td className="pr-4">{ago(test.createdAt)}</td>
                  <td>
                    <IconButton label={`Delete ${test.name}`} onClick={() => onDelete(test)}>
                      <Trash2 size={15} />
                    </IconButton>
                  </td>
                </tr>
                {open === test.id &&
                  test.results.map((row) => (
                    <tr key={row.id} className="border-b border-line/30 bg-panel text-xs">
                      <td colSpan={5} className="py-2.5 pl-9">
                        {row.from} → {row.to}
                      </td>
                      <td colSpan={3}>
                        <Badge tone={FOLDER[row.folder].tone}>
                          {row.status === 'FAILED' ? 'Not sent' : FOLDER[row.folder].label}
                        </Badge>
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PlacementScreen() {
  const query = useApi<List<Test>>('/placement-tests');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Test | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/placement-tests/${id}`), {
    success: 'Test deleted.',
    onSuccess: () => setDeleting(null),
  });
  return (
    <Page
      title="Inbox Placement Test"
      help={[
        'Choose the accounts to test and your own mailboxes.',
        'The app sends one real email from each account.',
        'It then looks in the inbox and the spam folder.',
      ]}
    >
      <Load query={query}>
        {({ items }) => {
          if (!items.length) {
            return (
              <Intro
                art={<Art />}
                title="Know where your emails land"
                text="Send a test to your own mailboxes and see if it arrives in the inbox or in spam."
                action={<Button onClick={() => setCreating(true)}>Run a free test</Button>}
                pill="Find delivery problems early"
                benefits={[
                  'Test before you launch a campaign',
                  'Compare your sending accounts',
                  'Uses only your own mailboxes',
                  'Real results, no estimates',
                ]}
              />
            );
          }
          const all = items.flatMap((test) => test.results);
          const rate = inboxRate(all);
          const tiles = [
            { label: 'Total Tests', value: items.length },
            { label: 'Average Inbox Rate', value: rate === null ? '—' : `${rate}%` },
            { label: 'Active Tests', value: items.filter((test) => count(test, 'PENDING')).length },
            {
              label: 'Needs Attention',
              value: items.filter((test) => count(test, 'SPAM') + count(test, 'MISSING')).length,
            },
          ];
          const shown = items.filter((test) =>
            test.name.toLowerCase().includes(search.trim().toLowerCase()),
          );
          return (
            <>
              <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {tiles.map(({ label, value }) => (
                  <Card key={label} className="p-4">
                    <p className="text-2xl font-semibold">{value}</p>
                    <p className="mt-1 text-xs text-neutral-600">{label}</p>
                  </Card>
                ))}
              </div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <SearchInput value={search} onChange={setSearch} placeholder="Search tests" />
                <Button className="ml-auto" onClick={() => setCreating(true)}>
                  <Plus size={16} aria-hidden /> Create New Test
                </Button>
              </div>
              {shown.length ? (
                <Rows tests={shown} onDelete={setDeleting} />
              ) : (
                <Empty title="No test matches" />
              )}
            </>
          );
        }}
      </Load>
      {creating && <NewTest onClose={() => setCreating(false)} />}
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete "${deleting?.name ?? ''}"?`}
        message="The results of this test are deleted. You cannot undo this."
        action="Delete"
      />
    </Page>
  );
}
