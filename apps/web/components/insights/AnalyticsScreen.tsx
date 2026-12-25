'use client';
import { ChevronDown, Download, GitCompare } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { downloadCsv } from '@/lib/api';
import { dateInZone, endOfDay, localZone, startOfDay } from '@/lib/dates';
import type { Account, Campaign, CampaignStats, Paged } from '@/lib/models';
import { useApi, withParams } from '@/lib/query';
import { Bar, Frame, Tile } from '../art';
import { percent, StatusBadge } from '../campaign/status';
import { Page } from '../shell/Page';
import { Empty, Intro, Load, SkeletonRows } from '../ui/feedback';
import { Menu, Picker, Popover } from '../ui/overlay';
import { Button, buttonClass, Card, Checkbox, Field, Input, PillTabs } from '../ui/primitives';
import { DayChart } from './DayChart';
import { type DayRow, fillDays } from './series';

type Totals = Omit<CampaignStats, 'leads'>;
interface Funnel {
  contacted: number;
  replied: number;
  positive: number;
  meeting: number;
  won: number;
}
interface Overview {
  totals: Totals;
  series: DayRow[];
  senders: Array<{ id: string; email: string } & Totals>;
  funnel: Funnel;
}
interface Compared {
  items: Array<Pick<Campaign, 'id' | 'name' | 'status' | 'kind'> & { stats: CampaignStats }>;
}
const DAY_MS = 86_400_000;
const PRESETS = [
  { value: '7', label: 'Last 7 days' },
  { value: '28', label: 'Last 28 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom dates' },
];

const Art = () => (
  <Frame>
    <div className="w-full space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {['Sent', 'Opened', 'Replied'].map((name) => (
          <Tile key={name} className="space-y-2">
            {name}
            <Bar className="w-2/3" />
          </Tile>
        ))}
      </div>
      <Tile className="animate-float">
        <svg viewBox="0 0 300 70" className="w-full" aria-hidden>
          <path
            d="M0 60 C40 60 50 14 90 18 S150 58 190 40 S250 6 300 14"
            fill="none"
            stroke="var(--series-1)"
            strokeWidth="2.5"
          />
          <path
            d="M0 64 C40 64 60 40 90 42 S150 64 190 56 S250 34 300 38"
            fill="none"
            stroke="var(--series-2)"
            strokeWidth="2.5"
          />
        </svg>
      </Tile>
    </div>
  </Frame>
);

function Stats({ totals, value }: { totals: Totals; value: number }) {
  const tiles = [
    { label: 'Leads Contacted', main: totals.contacted.toLocaleString() },
    { label: 'Emails Sent', main: totals.sent.toLocaleString() },
    { label: 'Open Rate', main: percent(totals.opened, totals.sent), sub: totals.opened },
    { label: 'Click Rate', main: percent(totals.clicked, totals.sent), sub: totals.clicked },
    { label: 'Reply Rate', main: percent(totals.replied, totals.sent), sub: totals.replied },
    { label: 'Bounce Rate', main: percent(totals.bounced, totals.sent), sub: totals.bounced },
    {
      label: 'Opportunities',
      main: totals.opportunities.toLocaleString(),
      note: `$${(totals.opportunities * value).toLocaleString()}`,
    },
  ];
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
      {tiles.map(({ label, main, sub, note }, index) => (
        <motion.div
          key={label}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.04 }}
        >
          <Card className="h-full p-4">
            <p className="text-2xl font-semibold tracking-tight">{main}</p>
            <p className="mt-1 text-xs text-neutral-600">
              {label}
              {sub !== undefined && ` · ${sub.toLocaleString()}`}
              {note && ` · ${note}`}
            </p>
          </Card>
        </motion.div>
      ))}
    </div>
  );
}

const STEPS: Array<{ key: keyof Funnel; label: string; note: string }> = [
  { key: 'contacted', label: 'Contacted', note: 'People emailed in these dates' },
  { key: 'replied', label: 'Replied', note: 'Of them, people who answered' },
  { key: 'positive', label: 'Positive', note: 'Replies marked interested' },
  { key: 'meeting', label: 'Meeting', note: 'Conversations with a meeting tag' },
  { key: 'won', label: 'Won', note: 'Deals closed as won' },
];

function FunnelCard({ funnel }: { funnel: Funnel }) {
  const top = Math.max(funnel.contacted, 1);
  return (
    <Card className="mt-4 p-5">
      <h2 className="font-semibold">Funnel</h2>
      <p className="mb-4 text-xs text-neutral-600">
        Each step is counted from your own rows in these dates. Nothing is estimated.
      </p>
      <ol className="space-y-2.5">
        {STEPS.map(({ key, label, note }, index) => {
          const value = funnel[key];
          const previous = index ? funnel[STEPS[index - 1]!.key] : 0;
          return (
            <li key={key} className="grid grid-cols-[7rem_1fr_7rem] items-center gap-3 text-sm">
              <span className="font-medium" title={note}>
                {label}
              </span>
              <span className="h-6 overflow-hidden rounded-md bg-neutral-100">
                <motion.span
                  className="block h-full rounded-md"
                  style={{ background: `var(--series-${(index % 2) + 1})` }}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max((value / top) * 100, value ? 1.5 : 0)}%` }}
                  transition={{ duration: 0.5, delay: index * 0.05 }}
                />
              </span>
              <span className="text-right tabular-nums">
                {value.toLocaleString()}
                {index > 0 && previous > 0 && (
                  <span className="ml-1.5 text-xs text-neutral-500">
                    {percent(value, previous)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

const COMPARE_ROWS: Array<{ label: string; value: (stats: CampaignStats) => string }> = [
  { label: 'Leads', value: (stats) => stats.leads.toLocaleString() },
  { label: 'Contacted', value: (stats) => stats.contacted.toLocaleString() },
  { label: 'Sent', value: (stats) => stats.sent.toLocaleString() },
  { label: 'Open Rate', value: (stats) => percent(stats.opened, stats.sent) },
  { label: 'Click Rate', value: (stats) => percent(stats.clicked, stats.sent) },
  { label: 'Reply Rate', value: (stats) => percent(stats.replied, stats.sent) },
  { label: 'Bounce Rate', value: (stats) => percent(stats.bounced, stats.sent) },
  { label: 'Opportunities', value: (stats) => stats.opportunities.toLocaleString() },
];

function Compare({ campaigns }: { campaigns: Campaign[] }) {
  const [ids, setIds] = useState<string[]>([]);
  const query = useApi<Compared>(ids.length >= 2 ? '/analytics/compare' : null, {
    ids: ids.join(','),
  });
  const toggle = (id: string, on: boolean) =>
    setIds((current) =>
      on ? (current.length < 5 ? [...current, id] : current) : current.filter((x) => x !== id),
    );
  return (
    <Card className="mt-4 p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">Compare Campaigns</h2>
        <span className="text-xs text-neutral-600">All time, two to five campaigns</span>
        <span className="ml-auto">
          <Popover
            align="end"
            className="max-h-80 w-72 space-y-1 overflow-y-auto"
            trigger={
              <Button variant="panel">
                <GitCompare size={14} aria-hidden /> Choose ({ids.length})
                <ChevronDown size={13} aria-hidden />
              </Button>
            }
          >
            {campaigns.map((item) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-neutral-100"
              >
                <Checkbox
                  label={`Compare ${item.name}`}
                  checked={ids.includes(item.id)}
                  onChange={(on) => toggle(item.id, on)}
                />
                <span className="truncate">{item.name}</span>
              </label>
            ))}
          </Popover>
        </span>
      </div>
      {ids.length < 2 ? (
        <p className="py-6 text-center text-neutral-600">Choose at least two campaigns.</p>
      ) : (
        <Load query={query}>
          {({ items }) => (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line/70 text-xs text-neutral-600">
                  <tr>
                    <th className="py-2.5 pr-4">
                      <span className="sr-only">Measure</span>
                    </th>
                    {items.map((item) => (
                      <th key={item.id} className="max-w-48 truncate pr-4 font-semibold">
                        {item.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((row) => (
                    <tr key={row.label} className="border-b border-line/40">
                      <td className="py-2.5 pr-4 text-neutral-600">{row.label}</td>
                      {items.map((item) => (
                        <td key={item.id} className="py-2.5 pr-4 tabular-nums">
                          {row.value(item.stats)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Load>
      )}
    </Card>
  );
}

const cell = 'py-3 pr-4 tabular-nums';
const HEADERS = ['Sent', 'Opened', 'Clicked', 'Replied', 'Bounced'];
const Numbers = ({ row }: { row: Omit<Totals, 'opportunities'> }) => (
  <>
    <td className={cell}>{row.sent.toLocaleString()}</td>
    {([row.opened, row.clicked, row.replied, row.bounced] as const).map((count, index) => (
      <td key={index} className={cell}>
        {count.toLocaleString()}{' '}
        <span className="text-xs text-neutral-500">{percent(count, row.sent)}</span>
      </td>
    ))}
  </>
);

function Tables({ senders, campaigns }: { senders: Overview['senders']; campaigns: Campaign[] }) {
  const [tab, setTab] = useState<'campaigns' | 'accounts'>('campaigns');
  const rows = tab === 'campaigns' ? campaigns.length : senders.length;
  return (
    <Card className="mt-4 p-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <PillTabs
          label="Campaigns or accounts"
          value={tab}
          onChange={setTab}
          items={[
            { value: 'campaigns', label: 'Campaigns' },
            { value: 'accounts', label: 'Email Accounts' },
          ]}
        />
        <span className="text-xs text-neutral-600">
          {tab === 'campaigns' ? 'All time' : 'In the chosen dates'}
        </span>
      </div>
      {rows ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-3xl text-left text-sm">
            <thead className="border-b border-line/70 text-xs text-neutral-600">
              <tr>
                <th className="py-2.5 pr-4">{tab === 'campaigns' ? 'Campaign' : 'Account'}</th>
                {HEADERS.map((header) => (
                  <th key={header} className="pr-4">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tab === 'campaigns'
                ? campaigns.map((item) => (
                    <tr key={item.id} className="border-b border-line/40">
                      <td className="max-w-72 py-3 pr-4">
                        <span className="flex items-center gap-2">
                          <Link
                            href={item.kind === 'SEQUENCE' ? `/campaign/${item.id}` : '/sent'}
                            className="truncate font-semibold hover:text-primary-600"
                          >
                            {item.name}
                          </Link>
                          <StatusBadge status={item.status} />
                        </span>
                      </td>
                      <Numbers row={item.stats} />
                    </tr>
                  ))
                : senders.map((item) => (
                    <tr key={item.id} className="border-b border-line/40">
                      <td className="max-w-72 truncate py-3 pr-4 font-semibold">{item.email}</td>
                      <Numbers row={item} />
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-8 text-center text-neutral-600">No emails in these dates.</p>
      )}
    </Card>
  );
}

export function AnalyticsScreen() {
  const zone = localZone();
  const day = (ago: number) => dateInZone(new Date(Date.now() - ago * DAY_MS).toISOString(), zone);
  const [preset, setPreset] = useState('28');
  const [range, setRange] = useState({ from: day(27), to: day(0) });
  const [campaignId, setCampaignId] = useState('');
  const valid = Boolean(range.from && range.to) && range.from <= range.to;
  const home = useApi<{ launched: number }>('/home');
  const campaigns = useApi<Paged<Campaign>>('/campaigns', { limit: 50 }).data?.items ?? [];
  const value = useApi<Account>('/account').data?.settings.opportunityValue ?? 0;
  const query = useApi<Overview>(valid ? '/analytics' : null, {
    from: valid ? startOfDay(range.from, zone) : '',
    to: valid ? endOfDay(range.to, zone) : '',
    timezone: zone,
    campaignId,
  });
  const launched = campaigns.filter((item) => item.launchedAt);
  const choose = (next: string) => {
    setPreset(next);
    if (next !== 'custom') setRange({ from: day(Number(next) - 1), to: day(0) });
  };
  const save = (kind: 'days' | 'campaigns' | 'accounts') => {
    if (!valid) return;
    const path = withParams('/api/analytics/export', {
      kind,
      from: startOfDay(range.from, zone),
      to: endOfDay(range.to, zone),
      timezone: zone,
      campaignId,
    });
    downloadCsv(path, `analytics-${kind}-${range.from}-${range.to}`).catch((error: Error) =>
      toast.error(error.message),
    );
  };
  return (
    <Page
      title="Analytics"
      help={[
        'Choose the dates and a campaign.',
        'Compare the open, click and reply rates.',
        'Watch the bounce rate. Under 3% is good.',
      ]}
    >
      <Load query={home} skeleton={<SkeletonRows />}>
        {({ launched: count }) =>
          count === 0 ? (
            <Intro
              art={<Art />}
              title="Measure what drives replies"
              text="See the results of your campaigns on one page, counted from your real emails."
              action={
                <Link href="/campaigns" className={buttonClass()}>
                  Create a Campaign
                </Link>
              }
              pill="Turn outreach data into decisions"
              benefits={[
                'See which campaigns work best',
                'Track replies, clicks, bounces and opportunities',
                'Find delivery problems early',
                'Compare your email accounts',
              ]}
            />
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <Picker
                  label="Campaign"
                  className="max-w-60"
                  value={campaignId}
                  onChange={setCampaignId}
                  options={[
                    { value: '', label: 'All Campaigns' },
                    ...launched.map((item) => ({ value: item.id, label: item.name })),
                  ]}
                />
                <Picker label="Dates" value={preset} onChange={choose} options={PRESETS} />
                {preset === 'custom' && (
                  <Popover
                    align="start"
                    className="w-64 space-y-3"
                    trigger={
                      <Button variant="panel">
                        {range.from || '…'} – {range.to || '…'}
                      </Button>
                    }
                  >
                    <Field label="From">
                      <Input
                        type="date"
                        max={range.to}
                        value={range.from}
                        onChange={(event) => setRange({ ...range, from: event.target.value })}
                      />
                    </Field>
                    <Field label="To">
                      <Input
                        type="date"
                        min={range.from}
                        max={day(0)}
                        value={range.to}
                        onChange={(event) => setRange({ ...range, to: event.target.value })}
                      />
                    </Field>
                  </Popover>
                )}
                <span className="ml-auto">
                  <Menu
                    trigger={
                      <Button disabled={!valid}>
                        <Download size={15} aria-hidden /> Download
                        <ChevronDown size={13} aria-hidden />
                      </Button>
                    }
                    items={[
                      { label: 'Per day (CSV)', onSelect: () => save('days') },
                      { label: 'Per campaign (CSV)', onSelect: () => save('campaigns') },
                      { label: 'Per email account (CSV)', onSelect: () => save('accounts') },
                    ]}
                  />
                </span>
              </div>
              {valid ? (
                <Load query={query}>
                  {(data) => (
                    <>
                      <Stats totals={data.totals} value={value} />
                      <Card className="p-5">
                        <h2 className="mb-2 font-semibold">Emails per day</h2>
                        <DayChart days={fillDays(data.series, range.from, range.to)} />
                      </Card>
                      <FunnelCard funnel={data.funnel} />
                      <Tables
                        senders={data.senders}
                        campaigns={
                          campaignId ? launched.filter((item) => item.id === campaignId) : launched
                        }
                      />
                      <Compare campaigns={launched} />
                    </>
                  )}
                </Load>
              ) : (
                <Empty title="Choose two dates" text="The first date must be before the last." />
              )}
            </>
          )
        }
      </Load>
    </Page>
  );
}
