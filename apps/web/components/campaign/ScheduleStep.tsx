'use client';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { allZones, dateInZone, DAYS, endOfDay, startOfDay } from '@/lib/dates';
import type { List, Schedule, ScheduleTemplate } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { Menu } from '../ui/overlay';
import {
  Button,
  Card,
  Checkbox,
  Field,
  IconButton,
  Input,
  NativeSelect,
  Switch,
} from '../ui/primitives';

const STORE = 'schedule-templates';
const TIMES = Array.from({ length: 48 }, (_, index) => {
  const hour = String(Math.floor(index / 2)).padStart(2, '0');
  return `${hour}:${index % 2 ? '30' : '00'}`;
}).concat('23:59');
const clock = (value: string) =>
  new Date(`2000-01-01T${value}`).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
/** Monday first, as in the screen. The API counts Sunday as 0. */
const ORDER = [1, 2, 3, 4, 5, 6, 0];
type Saved = Omit<Schedule, 'startsAt' | 'endsAt'>;
type Window = Schedule['windows'][number];

/** The countries the API has holiday rules for (domain/holidays.ts). */
const COUNTRIES: Array<[string, string]> = [
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['IE', 'Ireland'],
  ['CA', 'Canada'],
  ['AU', 'Australia'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['ES', 'Spain'],
  ['IT', 'Italy'],
  ['NL', 'Netherlands'],
  ['BR', 'Brazil'],
  ['IN', 'India'],
];

function TimeRange({
  from,
  to,
  label,
  onChange,
}: {
  from: string;
  to: string;
  label: string;
  onChange: (value: { from: string; to: string }) => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2">
        <NativeSelect
          aria-label={`${label} from`}
          value={from}
          onChange={(event) => onChange({ from: event.target.value, to })}
        >
          {[...new Set([from, ...TIMES])].sort().map((time) => (
            <option key={time} value={time}>
              {clock(time)}
            </option>
          ))}
        </NativeSelect>
        <ArrowRight size={14} className="shrink-0 text-neutral-500" aria-hidden />
        <NativeSelect
          aria-label={`${label} to`}
          value={to}
          onChange={(event) => onChange({ from, to: event.target.value })}
        >
          {[...new Set([to, ...TIMES])].sort().map((time) => (
            <option key={time} value={time}>
              {clock(time)}
            </option>
          ))}
        </NativeSelect>
      </div>
      {from >= to && (
        <span role="alert" className="mt-1 block text-xs text-error-600">
          End time must be after start time.
        </span>
      )}
    </>
  );
}

function DayPicker({
  days,
  label,
  onChange,
}: {
  days: number[];
  label: string;
  onChange: (days: number[]) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {ORDER.map((day) => (
        <label key={day} className="flex cursor-pointer items-center gap-2">
          <Checkbox
            label={`${label} ${DAYS[day]}`}
            checked={days.includes(day)}
            onChange={(on) => onChange(on ? [...days, day] : days.filter((item) => item !== day))}
          />
          {DAYS[day]}
        </label>
      ))}
    </div>
  );
}

/** Extra windows, such as Saturday mornings, on top of the main hours. */
function ExtraWindows({
  windows,
  onChange,
}: {
  windows: Window[];
  onChange: (windows: Window[]) => void;
}) {
  const change = (index: number, value: Partial<Window>) =>
    onChange(windows.map((window, at) => (at === index ? { ...window, ...value } : window)));
  return (
    <div className="sm:col-span-3">
      <span className="mb-1 block font-semibold">More Sending Windows</span>
      <p className="mb-3 text-xs text-neutral-500">
        Add hours on other days, or a second window on the same day. Windows that overlap join.
      </p>
      <div className="grid gap-3">
        {windows.map((window, index) => (
          <div key={index} className="grid gap-2 rounded-xl border border-line p-3">
            <div className="flex items-center gap-2">
              <TimeRange
                label={`Window ${index + 2}`}
                from={window.from}
                to={window.to}
                onChange={(range) => change(index, range)}
              />
              <IconButton
                label={`Remove window ${index + 2}`}
                className="ml-auto"
                onClick={() => onChange(windows.filter((_, at) => at !== index))}
              >
                <Trash2 size={14} aria-hidden />
              </IconButton>
            </div>
            <DayPicker
              label={`Window ${index + 2}`}
              days={window.days}
              onChange={(days) => change(index, { days })}
            />
            {!window.days.length && (
              <span role="alert" className="block text-xs text-error-600">
                Choose one day or more.
              </span>
            )}
          </div>
        ))}
      </div>
      {windows.length < 6 && (
        <Button
          size="sm"
          variant="panel"
          className="mt-3"
          onClick={() => onChange([...windows, { days: [6], from: '10:00', to: '13:00' }])}
        >
          <Plus size={14} aria-hidden /> Add Window
        </Button>
      )}
    </div>
  );
}

/** Templates were kept in the browser before. Moves them to the account one time. */
async function moveOldTemplates(): Promise<number> {
  const old = JSON.parse(localStorage.getItem(STORE) ?? '[]') as Saved[];
  // Removed first, so a second call cannot copy them again.
  localStorage.removeItem(STORE);
  for (const [index, schedule] of old.entries()) {
    try {
      await send('POST', '/schedule-templates', { name: schedule.name || 'Schedule', schedule });
    } catch (error) {
      localStorage.setItem(STORE, JSON.stringify(old.slice(index)));
      throw error;
    }
  }
  return old.length;
}

export function ScheduleStep({
  value,
  onChange,
}: {
  value: Schedule;
  onChange: (value: Schedule) => void;
}) {
  const zones = useMemo(() => allZones(), []);
  const templates = useApi<List<ScheduleTemplate>>('/schedule-templates');
  const saved = templates.data?.items ?? [];
  const { refetch } = templates;
  useEffect(() => {
    moveOldTemplates().then(
      (moved) => void (moved && refetch()),
      () => undefined,
    );
  }, [refetch]);
  const set = (change: Partial<Schedule>) => onChange({ ...value, ...change });
  const saveTemplate = useAction(
    () => {
      const { startsAt: _start, endsAt: _end, ...schedule } = value;
      const same = saved.find((item) => item.name === value.name.trim());
      return same
        ? send('PUT', `/schedule-templates/${same.id}`, { name: same.name, schedule })
        : send('POST', '/schedule-templates', { name: value.name, schedule });
    },
    { success: 'Template saved.' },
  );
  const removeTemplate = useAction((id: string) => send('DELETE', `/schedule-templates/${id}`), {
    success: 'Template removed.',
  });
  const setZone = (timezone: string) =>
    // The chosen calendar days stay the same in the new zone.
    set({
      timezone,
      startsAt: value.startsAt && startOfDay(dateInZone(value.startsAt, value.timezone), timezone),
      endsAt: value.endsAt && endOfDay(dateInZone(value.endsAt, value.timezone), timezone),
    });
  const all = value.days.length === 7;
  return (
    <>
      <Card className="overflow-hidden">
        <h3 className="bg-panel px-5 py-3.5 font-semibold">Customize Schedule</h3>
        <div className="grid gap-5 p-5 sm:grid-cols-3">
          <Field label="Schedule Name">
            <Input
              maxLength={80}
              value={value.name}
              onChange={(event) => set({ name: event.target.value })}
            />
          </Field>
          <Field label="Start Date" hint="Empty: start at launch">
            <Input
              type="date"
              value={value.startsAt ? dateInZone(value.startsAt, value.timezone) : ''}
              onChange={({ target }) =>
                set({ startsAt: target.value ? startOfDay(target.value, value.timezone) : null })
              }
            />
          </Field>
          <Field label="End Date" hint="Empty: no end">
            <Input
              type="date"
              value={value.endsAt ? dateInZone(value.endsAt, value.timezone) : ''}
              onChange={({ target }) =>
                set({ endsAt: target.value ? endOfDay(target.value, value.timezone) : null })
              }
            />
          </Field>
          <div>
            <span className="mb-1.5 block font-semibold">Hours</span>
            <TimeRange
              label="Hours"
              from={value.from}
              to={value.to}
              onChange={(range) => set(range)}
            />
          </div>
          <Field label="Select Timezone">
            <NativeSelect value={value.timezone} onChange={(event) => setZone(event.target.value)}>
              {[...new Set([value.timezone, ...zones])].map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Gap Between Emails" hint="Minutes, for each account">
            <Input
              type="number"
              min={0}
              max={240}
              value={value.gapMinutes}
              onChange={(event) =>
                set({ gapMinutes: Math.min(240, Math.max(0, Number(event.target.value) || 0)) })
              }
            />
          </Field>
          <div className="sm:col-span-3">
            <span className="mb-3 block font-semibold">Select Day</span>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <DayPicker label="Send on" days={value.days} onChange={(days) => set({ days })} />
              <Button
                size="sm"
                variant="panel"
                className="ml-auto"
                onClick={() => set({ days: all ? [1, 2, 3, 4, 5] : ORDER })}
              >
                {all ? 'Weekdays Only' : 'Select All'}
              </Button>
            </div>
            {!value.days.length && (
              <span role="alert" className="mt-2 block text-xs text-error-600">
                Choose one day or more.
              </span>
            )}
          </div>
          <ExtraWindows windows={value.windows} onChange={(windows) => set({ windows })} />
          <div className="flex items-start justify-between gap-4 sm:col-span-3">
            <div>
              <span className="block font-semibold">Send in Each Lead&apos;s Time Zone</span>
              <p className="text-xs text-neutral-500">
                The hours apply in the lead&apos;s own zone, from a timezone column in your CSV or
                from the lead&apos;s location. Leads without one use {value.timezone}. Daily limits
                still count days in {value.timezone}.
              </p>
            </div>
            <Switch
              label="Send in each lead's time zone"
              checked={value.leadTimezone}
              onChange={(leadTimezone) => set({ leadTimezone })}
            />
          </div>
          <div className="sm:col-span-3">
            <span className="mb-1 block font-semibold">Skip Public Holidays</span>
            <p className="mb-3 text-xs text-neutral-500">
              No emails on the national holidays of these countries, in the sending zone. Regional
              holidays are not included.
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {COUNTRIES.map(([code, name]) => (
                <label key={code} className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    label={`Skip holidays in ${name}`}
                    checked={value.holidays.includes(code)}
                    onChange={(on) =>
                      set({
                        holidays: on
                          ? [...value.holidays, code]
                          : value.holidays.filter((item) => item !== code),
                      })
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </div>
        </div>
      </Card>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <Menu
          align="start"
          trigger={
            <Button variant="panel" disabled={!saved.length}>
              Use a Saved Template
            </Button>
          }
          items={[
            ...saved.map((item) => ({
              label: item.name,
              // Templates saved before these fields existed get their defaults.
              onSelect: () =>
                set({ windows: [], leadTimezone: false, holidays: [], ...item.schedule }),
            })),
            ...saved.map((item) => ({
              label: `Remove ${item.name}`,
              icon: <Trash2 size={13} aria-hidden />,
              danger: true,
              onSelect: () => removeTemplate.mutate(item.id),
            })),
          ]}
        />
        <Button
          variant="panel"
          busy={saveTemplate.isPending}
          disabled={
            !value.name.trim() ||
            !value.days.length ||
            value.from >= value.to ||
            value.windows.some((window) => !window.days.length || window.from >= window.to)
          }
          onClick={() => saveTemplate.mutate()}
        >
          Save as a New Template
        </Button>
      </div>
    </>
  );
}
