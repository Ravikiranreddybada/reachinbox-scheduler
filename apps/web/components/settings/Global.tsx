'use client';
import { Check } from 'lucide-react';
import { useTheme } from 'next-themes';
import { type FormEvent, type ReactNode, useState } from 'react';
import { cn } from '@/lib/cn';
import type { Account, AccountSettings } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Load } from '../ui/feedback';
import { Button, Input, Switch } from '../ui/primitives';
import { TagInput } from '../ui/TagInput';
import { Group } from './SettingsFrame';

const THEMES = [
  { id: 'dark', label: 'Dark Theme', note: 'Easy on the eyes', sides: ['bg-[#0a0a0a]'] },
  { id: 'light', label: 'Light Theme', note: 'Clean and bright', sides: ['bg-white'] },
  {
    id: 'system',
    label: 'System Theme',
    note: 'Matches your device',
    sides: ['bg-[#0a0a0a]', 'bg-white'],
  },
] as const;

const Preview = ({ sides }: { sides: readonly string[] }) => (
  <span className="flex h-28 overflow-hidden rounded-lg" aria-hidden>
    {sides.map((side) => (
      <span key={side} className={cn('flex flex-1 gap-2 p-3', side)}>
        <span className="w-3 rounded bg-[#80808050]" />
        <span className="flex-1 space-y-2">
          <span className="block h-2.5 w-2/3 rounded bg-[#80808060]" />
          <span className="block h-8 rounded bg-[#80808035]" />
          <span className="block h-8 rounded bg-[#80808035]" />
        </span>
      </span>
    ))}
  </span>
);

const Line = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <div className="mb-5">
    <div className="flex items-center gap-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
    <p className="mt-1 max-w-xl text-xs text-neutral-600">{text}</p>
  </div>
);

function GlobalForm({ settings }: { settings: AccountSettings }) {
  const { setTheme } = useTheme();
  const aiEnabled = useApi<{ enabled: boolean }>('/ai').data?.enabled ?? false;
  const [value, setValue] = useState(String(settings.opportunityValue));
  const [cc, setCc] = useState(settings.cc);
  const [bcc, setBcc] = useState(settings.bcc);
  const save = useAction(
    (change: Partial<AccountSettings>) => send('PATCH', '/account', { settings: change }),
    { success: 'Settings saved.' },
  );
  const saveValue = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ opportunityValue: Math.min(10_000_000, Math.max(0, Number(value) || 0)) });
  };
  return (
    <>
      <Group title="Appearance">
        <div role="radiogroup" aria-label="Theme" className="grid gap-4 sm:grid-cols-3">
          {THEMES.map(({ id, label, note, sides }) => {
            const active = settings.theme === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setTheme(id);
                  save.mutate({ theme: id });
                }}
                className="text-left text-sm"
              >
                <span
                  className={cn(
                    'relative mb-2 block rounded-xl border-2 p-0.5 transition-colors',
                    active ? 'border-[#2a6bef]' : 'border-line hover:border-neutral-500',
                  )}
                >
                  <Preview sides={sides} />
                  {active && (
                    <span className="absolute bottom-2.5 left-2.5 grid size-5 place-items-center rounded-full bg-[#2a6bef] text-white">
                      <Check size={12} strokeWidth={3} aria-hidden />
                    </span>
                  )}
                </span>
                <b className="font-semibold">{label}</b>{' '}
                <span className="text-xs text-neutral-600">({note})</span>
              </button>
            );
          })}
        </div>
      </Group>
      <Group title="Default Opportunity Value">
        <form onSubmit={saveValue} className="flex items-center gap-2">
          <span aria-hidden>$</span>
          <Input
            type="number"
            min={0}
            max={10_000_000}
            aria-label="Value of one opportunity in dollars"
            className="w-40"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <Button type="submit" size="lg" variant="outline" aria-label="Save the value">
            <Check size={16} />
          </Button>
        </form>
        <p className="mt-2 text-xs text-neutral-600">Analytics uses it for all opportunities.</p>
      </Group>
      <Group title="Replies">
        <Line
          title="Automatically tag interest in replies"
          text="Simple word rules set “Interested” or “Meeting Booked”. An unclear reply gets no tag. Check the tag, because rules make mistakes."
        >
          <Switch
            label="Automatically tag interest in replies"
            checked={settings.autoTag}
            onChange={(autoTag) => save.mutate({ autoTag })}
          />
        </Line>
        {aiEnabled && settings.autoTag && (
          <Line
            title="Sort replies with AI"
            text="Gemini reads the new text of each reply and sets the tag. The text goes to Google Gemini. The word rules are used when AI does not answer."
          >
            <Switch
              label="Sort replies with AI"
              checked={settings.aiTag}
              onChange={(aiTag) => save.mutate({ aiTag })}
            />
          </Line>
        )}
        <Line
          title="Exclude automatic replies in analytics"
          text="Out-of-office messages do not count in your reply rate."
        >
          <Switch
            label="Exclude automatic replies in analytics"
            checked={settings.excludeAutomatic}
            onChange={(excludeAutomatic) => save.mutate({ excludeAutomatic })}
          />
        </Line>
      </Group>
      <Group title="Global Campaign Settings">
        <p className="mb-3 text-xs text-neutral-600">
          New campaigns start with these CC and BCC addresses.
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-1.5 text-sm font-semibold">CC</p>
            <TagInput label="CC address" email max={10} value={cc} onChange={setCc} />
          </div>
          <div>
            <p className="mb-1.5 text-sm font-semibold">BCC</p>
            <TagInput label="BCC address" email max={10} value={bcc} onChange={setBcc} />
          </div>
        </div>
        <Button className="mt-4" busy={save.isPending} onClick={() => save.mutate({ cc, bcc })}>
          Save
        </Button>
      </Group>
    </>
  );
}

export function Global() {
  const query = useApi<Account>('/account');
  return <Load query={query}>{({ settings }) => <GlobalForm settings={settings} />}</Load>;
}
