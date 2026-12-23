'use client';
import { useReducedMotion } from 'motion/react';
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';
import { cn } from '@/lib/cn';
import { PillTabs } from '../ui/primitives';
import { type Day, SERIES, type SeriesKey } from './series';

const label = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
const TICK = { fill: 'var(--neutral-600)', fontSize: 11 };

function Tip({ active, payload, label: day }: TooltipContentProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-line/70 bg-card px-3 py-2 text-xs shadow-card">
      <b className="mb-1.5 block">{label(String(day))}</b>
      {payload.map((row) => (
        <p key={String(row.dataKey)} className="flex items-center gap-2 py-0.5">
          <span className="h-0.5 w-3 rounded" style={{ background: row.color }} />
          <b className="tabular-nums">{Number(row.value).toLocaleString()}</b>
          <span className="text-neutral-600">{row.name}</span>
        </p>
      ))}
    </div>
  );
}

/** Emails per day. The table view shows the same numbers without colour. */
export function DayChart({ days }: { days: Day[] }) {
  const [hidden, setHidden] = useState<SeriesKey[]>([]);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const still = useReducedMotion();
  const shown = SERIES.filter(({ key }) => !hidden.includes(key));
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Lines in the chart">
          {SERIES.map(({ key, label: name, color }) => {
            const off = hidden.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={!off}
                onClick={() =>
                  setHidden((keys) => (off ? keys.filter((item) => item !== key) : [...keys, key]))
                }
                className={cn(
                  'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs transition-colors hover:bg-panel',
                  off && 'line-through opacity-50',
                )}
              >
                <span className="h-0.5 w-4 rounded" style={{ background: color }} /> {name}
              </button>
            );
          })}
        </div>
        <PillTabs
          label="Chart or table"
          value={view}
          onChange={setView}
          items={[
            { value: 'chart', label: 'Chart' },
            { value: 'table', label: 'Table' },
          ]}
        />
      </div>
      {view === 'chart' ? (
        <div
          className="h-72"
          role="img"
          aria-label="Emails per day. Use the table view for numbers."
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={days} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="var(--hairline)" strokeOpacity={0.6} />
              <XAxis
                dataKey="day"
                tickFormatter={label}
                tick={TICK}
                tickLine={false}
                axisLine={{ stroke: 'var(--hairline)' }}
                minTickGap={36}
              />
              <YAxis allowDecimals={false} tick={TICK} tickLine={false} axisLine={false} />
              <Tooltip
                content={Tip}
                cursor={{ stroke: 'var(--neutral-500)', strokeDasharray: '3 3' }}
              />
              {shown.map(({ key, label: name, color }) => (
                <Line
                  key={key}
                  dataKey={key}
                  name={name}
                  type="linear"
                  stroke={color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  dot={false}
                  activeDot={{ r: 4, stroke: 'var(--card-bg)', strokeWidth: 2 }}
                  isAnimationActive={!still}
                  animationDuration={700}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-left text-sm tabular-nums">
            <thead className="sticky top-0 bg-card text-xs text-neutral-600">
              <tr>
                <th className="py-2">Day</th>
                {SERIES.map(({ key, label: name }) => (
                  <th key={key}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...days].reverse().map((day) => (
                <tr key={day.day} className="border-t border-line/40">
                  <td className="py-1.5">{label(day.day)}</td>
                  {SERIES.map(({ key }) => (
                    <td key={key}>{day[key]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
