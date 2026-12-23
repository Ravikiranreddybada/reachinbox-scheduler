'use client';
import { ArrowRight, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { allZones, dateInZone, DAYS, endOfDay, startOfDay } from '@/lib/dates';
import type { Schedule } from '@/lib/models';
import { Menu } from '../ui/overlay';
import { Button, Card, Checkbox, Field, Input, NativeSelect } from '../ui/primitives';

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

function readSaved(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '[]') as Saved[];
  } catch {
    return [];
  }
}

export function ScheduleStep({
  value,
  onChange,
}: {
  value: Schedule;
  onChange: (value: Schedule) => void;
}) {
  const zones = useMemo(() => allZones(), []);
  const [saved, setSaved] = useState<Saved[]>(readSaved);
  const set = (change: Partial<Schedule>) => onChange({ ...value, ...change });
  const store = (items: Saved[]) => {
    localStorage.setItem(STORE, JSON.stringify(items));
    setSaved(items);
  };
  const saveTemplate = () => {
    const { startsAt: _start, endsAt: _end, ...rest } = value;
    store([...saved.filter((item) => item.name !== rest.name), rest]);
    toast.success('Template saved in this browser.');
  };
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
            <div className="flex items-center gap-2">
              <NativeSelect
                aria-label="From"
                value={value.from}
                onChange={(event) => set({ from: event.target.value })}
              >
                {[...new Set([value.from, ...TIMES])].sort().map((time) => (
                  <option key={time} value={time}>
                    {clock(time)}
                  </option>
                ))}
              </NativeSelect>
              <ArrowRight size={14} className="shrink-0 text-neutral-500" aria-hidden />
              <NativeSelect
                aria-label="To"
                value={value.to}
                onChange={(event) => set({ to: event.target.value })}
              >
                {[...new Set([value.to, ...TIMES])].sort().map((time) => (
                  <option key={time} value={time}>
                    {clock(time)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {value.from >= value.to && (
              <span role="alert" className="mt-1 block text-xs text-error-600">
                End time must be after start time.
              </span>
            )}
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
              {ORDER.map((day) => (
                <label key={day} className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    label={DAYS[day]!}
                    checked={value.days.includes(day)}
                    onChange={(on) =>
                      set({
                        days: on ? [...value.days, day] : value.days.filter((item) => item !== day),
                      })
                    }
                  />
                  {DAYS[day]}
                </label>
              ))}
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
            ...saved.map((item) => ({ label: item.name, onSelect: () => set(item) })),
            {
              label: 'Remove all templates',
              icon: <Trash2 size={13} aria-hidden />,
              danger: true,
              onSelect: () => store([]),
            },
          ]}
        />
        <Button variant="panel" disabled={!value.name.trim()} onClick={saveTemplate}>
          Save as a New Template
        </Button>
      </div>
    </>
  );
}
