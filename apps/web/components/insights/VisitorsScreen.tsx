'use client';
import { Check, Copy, Globe, Plus, Trash2, UserRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { ago } from '@/lib/dates';
import type { List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useApp } from '../AppProvider';
import { Page } from '../shell/Page';
import { Empty, Intro, Load } from '../ui/feedback';
import { Confirm, Modal, Picker } from '../ui/overlay';
import { Badge, Button, Card, Field, IconButton, Input, Switch } from '../ui/primitives';

interface Site {
  id: string;
  domain: string;
  visits: number;
  snippet: string;
  slackAlerts: boolean;
}
interface Visitor {
  visitorId: string;
  visits: number;
  firstSeen: string;
  lastSeen: string;
  lastPath: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
}

/** A turning globe with people on it. */
const GlobeArt = () => (
  <div className="relative mx-auto aspect-square w-full max-w-80">
    <svg viewBox="0 0 200 200" className="size-full text-neutral-600" aria-hidden>
      <g fill="none" stroke="currentColor" strokeWidth=".7">
        <circle cx="100" cy="100" r="90" />
        {[32, 66].map((rx) => (
          <ellipse key={rx} cx="100" cy="100" rx={rx} ry="90" />
        ))}
        <path d="M100 10v180M10 100h180M24 55h152M24 145h152" />
      </g>
    </svg>
    {['top-[8%] left-[62%]', 'top-[34%] left-[18%]', 'top-[62%] left-[70%]'].map((place, index) => (
      <span
        key={place}
        className={`absolute grid size-10 animate-float place-items-center rounded-full bg-neutral-300 ${place}`}
        style={{ animationDelay: `${index * 0.6}s` }}
      >
        <UserRound size={18} />
      </span>
    ))}
    <Card className="absolute right-0 bottom-2 p-3 text-xs shadow-card">
      <b className="block">Lead from your campaign</b>
      <span className="text-neutral-600">Opened /pricing</span>
    </Card>
  </div>
);

function AddSite({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const [domain, setDomain] = useState('');
  const add = useAction(() => send<Site>('POST', '/websites', { domain: domain.trim() }), {
    success: 'Website added. Now put the code on your pages.',
    onSuccess: ({ id }) => {
      onDone(id);
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (domain.trim()) add.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a new website"
      description="See which of your leads visit your website"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-site" busy={add.isPending} disabled={!domain.trim()}>
            Continue
          </Button>
        </>
      }
    >
      <form id="add-site" onSubmit={submit}>
        <Field
          label="Website"
          hint="Tell your visitors about this in the privacy notice of your website."
        >
          <Input
            autoFocus
            placeholder="https://yourdomain.com"
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
          />
        </Field>
      </form>
    </Modal>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => toast.error('Could not copy. Select the text and copy it.'),
    );
  return (
    <IconButton label={label} onClick={() => void copy()}>
      {copied ? <Check size={15} className="text-success-600" /> : <Copy size={15} />}
    </IconButton>
  );
}

function Visitors({ site }: { site: Site }) {
  const query = useApi<List<Visitor>>(`/websites/${site.id}/visitors`);
  return (
    <>
      <Card className="mb-5 p-4">
        <p className="mb-2 text-sm font-semibold">
          Put this code before {'</head>'} on each page of {site.domain}
        </p>
        <div className="flex items-center gap-2 rounded-lg bg-panel py-1 pr-1 pl-3">
          <code className="min-w-0 flex-1 overflow-x-auto text-xs whitespace-nowrap">
            {site.snippet}
          </code>
          <CopyButton text={site.snippet} label="Copy the code" />
        </div>
      </Card>
      <Load query={query}>
        {({ items }) =>
          items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-2xl text-left text-sm">
                <thead className="border-b border-line/70 text-xs text-neutral-600">
                  <tr>
                    {['Visitor', 'Company', 'Last Page', 'Visits', 'First Seen', 'Last Seen'].map(
                      (header) => (
                        <th key={header} className="py-3 pr-4 first:pl-2">
                          {header}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.visitorId} className="border-b border-line/40 hover:bg-panel">
                      <td className="py-3 pr-4 pl-2">
                        {row.email ? (
                          <>
                            <b className="block font-semibold">
                              {`${row.firstName ?? ''} ${row.lastName ?? ''}`.trim() || row.email}
                            </b>
                            <span className="text-xs text-neutral-500">{row.email}</span>
                          </>
                        ) : (
                          <Badge>Unknown visitor</Badge>
                        )}
                      </td>
                      <td className="pr-4">{row.company || '—'}</td>
                      <td className="max-w-56 truncate pr-4">{row.lastPath}</td>
                      <td className="pr-4 tabular-nums">{row.visits}</td>
                      <td className="pr-4">{ago(row.firstSeen)}</td>
                      <td>{ago(row.lastSeen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title="No visits yet"
              text="Visits show here when the code is on your website."
            />
          )
        }
      </Load>
      <p className="mt-4 text-xs text-neutral-500">
        A name shows only when the person came from a link in your email. Other visitors stay
        unknown.
      </p>
    </>
  );
}

/** L28: post to Slack when a known lead is on this site, at most once a day per lead. */
function SlackAlerts({ site }: { site: Site }) {
  const { user } = useApp();
  const connected = Boolean(user.slackConnection);
  const change = useAction(
    (on: boolean) => send('PATCH', `/websites/${site.id}`, { slackAlerts: on }),
    { success: (_, on) => (on ? 'Slack alerts are on.' : 'Slack alerts are off.') },
  );
  return (
    <span
      className="flex items-center gap-2 text-sm text-neutral-600"
      title={connected ? undefined : 'Connect Slack in Settings › Integrations first.'}
    >
      <Switch
        label="Slack alert for known visitors"
        checked={connected && site.slackAlerts}
        disabled={!connected || change.isPending}
        onChange={(on) => change.mutate(on)}
      />
      Slack alert
    </span>
  );
}

export function VisitorsScreen() {
  const query = useApi<List<Site>>('/websites');
  const [siteId, setSiteId] = useState('');
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Site | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/websites/${id}`), {
    success: 'Website deleted.',
    onSuccess: () => setDeleting(null),
  });
  return (
    <Page
      title="Website Visitor"
      help={[
        'Add your website.',
        'Put one line of code on its pages.',
        'See which leads come back after your email.',
      ]}
    >
      <Load query={query}>
        {({ items }) => {
          const site = items.find((item) => item.id === siteId) ?? items[0];
          if (!site) {
            return (
              <Intro
                art={<GlobeArt />}
                title="Turn website visitors into leads"
                text="Know when a person from your campaign visits your website."
                action={<Button onClick={() => setAdding(true)}>Find Your Visitors</Button>}
                pill="Free, with no limit on visits"
                benefits={[
                  'See which leads visit your website',
                  'See the pages that they read',
                  'Write to them at the right moment',
                  'Unknown visitors stay private',
                ]}
              />
            );
          }
          return (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Globe size={16} className="text-neutral-600" aria-hidden />
                <Picker
                  label="Website"
                  value={site.id}
                  onChange={setSiteId}
                  options={items.map((item) => ({ value: item.id, label: item.domain }))}
                />
                <span className="text-neutral-600">{site.visits.toLocaleString()} page views</span>
                <SlackAlerts site={site} />
                <IconButton label={`Delete ${site.domain}`} onClick={() => setDeleting(site)}>
                  <Trash2 size={15} />
                </IconButton>
                <Button className="ml-auto" onClick={() => setAdding(true)}>
                  <Plus size={16} aria-hidden /> Add Website
                </Button>
              </div>
              <Visitors key={site.id} site={site} />
            </>
          );
        }}
      </Load>
      {adding && <AddSite onClose={() => setAdding(false)} onDone={setSiteId} />}
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete ${deleting?.domain ?? ''}?`}
        message="All stored visits of this website are deleted too. You cannot undo this."
        action="Delete"
      />
    </Page>
  );
}
