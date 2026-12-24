'use client';
import { BarChart3, Mail, Send, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import { cn } from '@/lib/cn';
import type { List, MailHost, Options, Sender, Signature } from '@/lib/models';
import { useApi } from '@/lib/query';
import { TagInput } from '../ui/TagInput';
import { Picker } from '../ui/overlay';
import { Badge, buttonClass, Card, Checkbox, Input, SearchInput, Switch } from '../ui/primitives';

const SECTIONS = [
  { id: 'email', label: 'Email Settings', Icon: Mail },
  { id: 'rules', label: 'Sending Rules', Icon: Send },
  { id: 'tracking', label: 'Tracking', Icon: BarChart3 },
  { id: 'deliverability', label: 'Deliverability Settings', Icon: ShieldCheck },
  { id: 'additional', label: 'Additional Settings', Icon: SlidersHorizontal },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

function Section({ id, children }: { id: SectionId; children: ReactNode }) {
  const { label, Icon } = SECTIONS.find((section) => section.id === id)!;
  return (
    <Card id={`options-${id}`} data-section={id} className="scroll-mt-20 overflow-hidden">
      <h3 className="flex items-center gap-2 bg-panel px-5 py-4 text-base font-semibold">
        <Icon size={16} aria-hidden /> {label}
      </h3>
      <div className="divide-y divide-line/40 px-5">{children}</div>
    </Card>
  );
}

const Row = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-4 py-5">
    <div className="max-w-md min-w-0 flex-1 basis-60">
      <h4 className="font-semibold">{title}</h4>
      <p className="mt-0.5 text-xs text-neutral-600">{text}</p>
    </div>
    {children}
  </div>
);

const NO_SIGNATURE = 'none';

const HOSTS: Array<{ id: MailHost; label: string }> = [
  { id: 'google', label: 'Google' },
  { id: 'microsoft', label: 'Microsoft' },
  { id: 'other', label: 'Other hosts' },
  { id: 'gateway', label: 'Security gateways' },
];

function SignaturePicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const signatures = useApi<List<Signature>>('/signatures').data?.items ?? [];
  // A deleted signature reads as none, which is also what the server does.
  const current = signatures.some((item) => item.id === value) ? value! : NO_SIGNATURE;
  return (
    <Row
      title="Signature"
      text={
        signatures.length
          ? 'Added under every email. {{sender_name}}, {{sender_first_name}} and {{sender_email}} take the values of the account that sends it.'
          : 'You have no signature yet. Write one in the Onebox, under Signatures.'
      }
    >
      <Picker
        label="Signature"
        value={current}
        onChange={(id) => onChange(id === NO_SIGNATURE ? null : id)}
        options={[
          { value: NO_SIGNATURE, label: 'No signature' },
          ...signatures.map((item) => ({ value: item.id, label: item.name })),
        ]}
      />
    </Row>
  );
}

function Senders({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const [search, setSearch] = useState('');
  const senders = useApi<List<Sender>>('/senders').data?.items ?? [];
  const shown = senders.filter((sender) => sender.email.includes(search.trim().toLowerCase()));
  const tags = [...new Set(senders.flatMap((sender) => sender.tags))].sort();
  if (!senders.length) {
    return (
      <div className="py-6 text-center">
        <p className="mb-3 text-neutral-600">Connect an email account first.</p>
        <Link href="/email-accounts" className={buttonClass()}>
          Connect Account
        </Link>
      </div>
    );
  }
  return (
    <div className="py-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-semibold">Email Accounts</h4>
          <p className="text-xs text-neutral-600">
            {value.length} selected. Each lead gets all emails from one account.
          </p>
        </div>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search accounts"
          shortcut={null}
        />
      </div>
      {tags.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-neutral-600">Add every account tagged</span>
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className="rounded-full bg-panel px-2.5 py-1 font-medium hover:bg-neutral-200"
              onClick={() =>
                onChange([
                  ...new Set([
                    ...value,
                    ...senders
                      .filter((sender) => sender.tags.includes(tag))
                      .map((sender) => sender.id),
                  ]),
                ])
              }
            >
              {tag}
            </button>
          ))}
        </div>
      )}
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {shown.map((sender) => (
          <li key={sender.id}>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-panel">
              <Checkbox
                label={sender.email}
                checked={value.includes(sender.id)}
                onChange={(on) =>
                  onChange(on ? [...value, sender.id] : value.filter((id) => id !== sender.id))
                }
              />
              <span className="min-w-0 flex-1 truncate">{sender.email}</span>
              {sender.tags.map((tag) => (
                <Badge key={tag}>{tag}</Badge>
              ))}
              {!sender.active && (
                <Badge tone={sender.quarantinedAt ? 'error' : 'warning'}>
                  {sender.quarantinedAt ? 'Paused by SupMail' : 'Paused'}
                </Badge>
              )}
              <span className="text-xs text-neutral-500">
                {sender.dailyLimit ? `${sender.dailyLimit} per day` : 'No daily limit'}
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

const NumberInput = ({
  label,
  value,
  onChange,
  min = 1,
  max,
  placeholder,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max: number;
  placeholder?: string;
}) => (
  <Input
    type="number"
    aria-label={label}
    className="w-28"
    min={min}
    max={max}
    placeholder={placeholder}
    value={value ?? ''}
    onChange={({ target }) =>
      onChange(target.value === '' ? null : Math.min(max, Math.max(min, Number(target.value))))
    }
  />
);

export function OptionsStep({
  value,
  onChange,
  senderIds,
  onSenders,
  tags,
  onTags,
}: {
  value: Options;
  onChange: (value: Options) => void;
  senderIds: string[];
  onSenders: (ids: string[]) => void;
  tags: string[];
  onTags: (tags: string[]) => void;
}) {
  const [active, setActive] = useState<SectionId>('email');
  const aiEnabled = useApi<{ enabled: boolean }>('/ai').data?.enabled ?? false;
  const set = (change: Partial<Options>) => onChange({ ...value, ...change });
  const toggle = (field: keyof Options, label: string) => (
    <Switch
      label={label}
      checked={value[field] === true}
      onChange={(checked) => set({ [field]: checked })}
    />
  );
  // The menu follows the section that is on screen.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.find((entry) => entry.isIntersecting);
        if (seen) setActive((seen.target as HTMLElement).dataset.section as SectionId);
      },
      { rootMargin: '-15% 0px -70% 0px' },
    );
    document.querySelectorAll('[data-section]').forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);

  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_1fr]">
      <nav aria-label="Options" className="hidden lg:block">
        <ul className="sticky top-20 space-y-1">
          {SECTIONS.map(({ id, label, Icon }) => (
            <li key={id}>
              <button
                type="button"
                aria-current={active === id}
                onClick={() =>
                  document.getElementById(`options-${id}`)?.scrollIntoView({ behavior: 'smooth' })
                }
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left font-medium text-neutral-600 transition-colors hover:text-ink',
                  active === id && 'bg-panel text-ink',
                )}
              >
                <Icon size={14} aria-hidden /> {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="space-y-6">
        <Section id="email">
          <Senders value={senderIds} onChange={onSenders} />
          <SignaturePicker
            value={value.signatureId}
            onChange={(signatureId) => set({ signatureId })}
          />
          <Row
            title="Quote Earlier Email"
            text="A follow-up in the same thread shows the email the lead got before it, as mail apps do when you answer."
          >
            {toggle('quotePrevious', 'Quote earlier email')}
          </Row>
        </Section>
        <Section id="rules">
          <Row title="Stop on Reply" text="Send no more emails to a lead who answers.">
            {toggle('stopOnReply', 'Stop on reply')}
          </Row>
          <Row
            title="Stop on Domain Reply"
            text="When one person answers, stop for the whole company."
          >
            {toggle('stopOnDomainReply', 'Stop on domain reply')}
          </Row>
          <Row
            title="Bounce Protection"
            text="Pause the campaign when too many emails bounce. The check starts after 50 emails."
          >
            <div className="flex items-center gap-3">
              {value.bounceProtection && (
                <>
                  <NumberInput
                    label="Bounce limit in percent"
                    value={value.bounceThreshold}
                    max={50}
                    onChange={(bounceThreshold) => set({ bounceThreshold: bounceThreshold ?? 5 })}
                  />
                  %
                </>
              )}
              {toggle('bounceProtection', 'Bounce protection')}
            </div>
          </Row>
          <Row title="Daily Limit" text="The most emails this campaign sends in one day.">
            <NumberInput
              label="Daily limit"
              value={value.dailyLimit}
              max={10_000}
              onChange={(dailyLimit) => set({ dailyLimit: dailyLimit ?? 200 })}
            />
          </Row>
          <Row title="Max New Leads Per Day" text="Leave this empty for no separate limit.">
            <NumberInput
              label="Max new leads per day"
              value={value.maxNewLeadsPerDay}
              max={10_000}
              placeholder="No limit"
              onChange={(maxNewLeadsPerDay) => set({ maxNewLeadsPerDay })}
            />
          </Row>
          <Row
            title="Company Daily Cap"
            text="The most emails a day to people at one company domain, counted across all your campaigns. Shared domains like gmail.com do not count. A lead already in another running campaign is always skipped."
          >
            <NumberInput
              label="Company daily cap"
              value={value.companyDailyCap}
              max={1000}
              placeholder="No limit"
              onChange={(companyDailyCap) => set({ companyDailyCap })}
            />
          </Row>
          <Row
            title="Prioritize New Leads"
            text="When the daily limit is short, first emails go out today and follow-ups wait for the next day."
          >
            {toggle('prioritizeNewLeads', 'Prioritize new leads')}
          </Row>
          <Row
            title="Auto-Optimize A/Z Tests"
            text="Use the best version more often. This changes follow-up steps only, because the first emails are planned at launch."
          >
            <Picker
              label="Auto-optimize"
              value={value.autoOptimize}
              onChange={(autoOptimize) => set({ autoOptimize })}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'reply', label: 'By reply rate' },
                { value: 'open', label: 'By open rate' },
                { value: 'click', label: 'By click rate' },
              ]}
            />
          </Row>
          <Row
            title="Unsubscribe Link"
            text="Add a link at the end of each email. A person who uses it gets no more emails."
          >
            {toggle('unsubscribeLink', 'Unsubscribe link')}
          </Row>
          {value.unsubscribeLink && (
            <Row
              title="Unsubscribe Choices"
              text="What a person can choose on the unsubscribe page. The button in mail apps always stops all emails."
            >
              <Picker
                label="Unsubscribe choices"
                value={value.unsubscribeScope}
                onChange={(unsubscribeScope) => set({ unsubscribeScope })}
                options={[
                  { value: 'all', label: 'Stop all emails' },
                  { value: 'campaign', label: 'All, or this campaign' },
                ]}
              />
            </Row>
          )}
        </Section>
        <Section id="tracking">
          <Row
            title="Open Tracking"
            text="Add a small image to count opens. Some mail apps load it alone."
          >
            {toggle('openTracking', 'Open tracking')}
          </Row>
          <Row title="Link Tracking" text="Send links through this app to count clicks.">
            {toggle('linkTracking', 'Link tracking')}
          </Row>
        </Section>
        <Section id="deliverability">
          <Row
            title="Match Mail Provider"
            text="Send to Google addresses from a Google account, and to Microsoft addresses from a Microsoft account, when you selected one."
          >
            {toggle('matchProvider', 'Match mail provider')}
          </Row>
          <Row
            title="Spread Across Domains"
            text="When your accounts use more than one domain, each domain sends an equal share, however many accounts it has."
          >
            {toggle('spreadDomains', 'Spread across domains')}
          </Row>
          <Row
            title="Skip Leads by Mail Host"
            text="Leave out leads whose mail runs through these. A security gateway, such as Mimecast or Proofpoint, filters cold email harder. Preflight shows how many leads each one has."
          >
            <div className="flex flex-wrap justify-end gap-x-4 gap-y-2">
              {HOSTS.map(({ id, label }) => (
                <label key={id} className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    label={`Skip ${label}`}
                    checked={value.skipProviders.includes(id)}
                    onChange={(on) =>
                      set({
                        skipProviders: on
                          ? [...value.skipProviders, id]
                          : value.skipProviders.filter((item) => item !== id),
                      })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </Row>
          <Row
            title="Skip Dead Domains"
            text="Do not email a lead whose domain cannot receive mail. This does not check that the mailbox exists."
          >
            {toggle('skipUndeliverable', 'Skip dead domains')}
          </Row>
          <Row
            title="Text Only"
            text="Send without HTML. Opens and clicks are not counted for these emails."
          >
            <Picker
              label="Text only"
              value={value.textOnly}
              onChange={(textOnly) => set({ textOnly })}
              options={[
                { value: 'off', label: 'Off' },
                { value: 'first', label: 'First email only' },
                { value: 'all', label: 'All emails' },
              ]}
            />
          </Row>
        </Section>
        <Section id="additional">
          {aiEnabled && (
            <Row
              title="AI Reply Drafts"
              text="Write a draft answer for each new reply. It waits in the Onebox under Drafts, and nothing is sent by itself."
            >
              {toggle('aiReplyDrafts', 'AI reply drafts')}
            </Row>
          )}
          <Row title="Prospect Value" text="What one opportunity is worth. Analytics uses it.">
            <NumberInput
              label="Prospect value"
              value={value.prospectValue}
              min={0}
              max={10_000_000}
              onChange={(prospectValue) => set({ prospectValue: prospectValue ?? 0 })}
            />
          </Row>
          <Row title="Tags" text="Group campaigns. Press Enter after each tag.">
            <TagInput label="Tags" value={tags} onChange={onTags} max={10} />
          </Row>
          <Row title="CC" text="These addresses get a copy of each email.">
            <TagInput label="CC" email value={value.cc} onChange={(cc) => set({ cc })} max={10} />
          </Row>
          <Row title="BCC" text="These addresses get a hidden copy of each email.">
            <TagInput
              label="BCC"
              email
              value={value.bcc}
              onChange={(bcc) => set({ bcc })}
              max={10}
            />
          </Row>
        </Section>
      </div>
    </div>
  );
}
