'use client';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import { send, useAction } from '@/lib/query';
import { Button, Card, Field, Input, NativeSelect, PillTabs } from '../ui/primitives';

type Kind = 'leads' | 'suppressions' | 'blocklist';
interface Preview {
  headers: string[];
  rowCount: number;
  tooMany: boolean;
  mapping: Record<string, string>;
  sample: Array<Record<string, string>>;
}
interface Result {
  rows: number;
  added: number;
  existing: number;
  invalid: Array<{ row: number; reason: string }>;
  moreInvalid: number;
  listName?: string;
}

const KINDS = [
  { value: 'leads', label: 'Leads' },
  { value: 'suppressions', label: 'Unsubscribed and bounced' },
  { value: 'blocklist', label: 'Blocked domains' },
] as const;
const FIELDS: Record<Kind, Array<{ value: string; label: string }>> = {
  leads: [
    { value: 'email', label: 'Email' },
    { value: 'firstName', label: 'First name' },
    { value: 'lastName', label: 'Last name' },
    { value: 'company', label: 'Company' },
    { value: 'title', label: 'Job title' },
    { value: 'location', label: 'Location' },
    { value: 'phone', label: 'Phone' },
    { value: 'website', label: 'Website' },
    { value: 'linkedin', label: 'LinkedIn' },
    { value: 'custom', label: 'Keep as custom column' },
  ],
  suppressions: [
    { value: 'email', label: 'Email' },
    { value: 'reason', label: 'Reason' },
    { value: 'note', label: 'Note' },
  ],
  blocklist: [{ value: 'value', label: 'Domain or email' }],
};
const SINGLE: Record<Kind, string> = { leads: 'lead', suppressions: 'address', blocklist: 'entry' };
const WORD: Record<Kind, string> = {
  leads: 'leads',
  suppressions: 'addresses',
  blocklist: 'entries',
};

export function MoveIn() {
  const [kind, setKind] = useState<Kind>('leads');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [listName, setListName] = useState('');
  const [result, setResult] = useState<Result | null>(null);

  const reset = () => {
    setCsv('');
    setFileName('');
    setPreview(null);
    setResult(null);
  };
  const read = useAction(
    (input: { kind: Kind; csv: string }) => send<Preview>('POST', '/move-in/preview', input),
    {
      onSuccess: (data) => {
        setPreview(data);
        setMapping(data.mapping);
      },
    },
  );
  const run = useAction(
    () =>
      send<Result>('POST', '/move-in/run', {
        kind,
        csv,
        mapping,
        ...(kind === 'leads' && listName.trim() ? { listName: listName.trim() } : {}),
      }),
    { onSuccess: setResult },
  );
  const needed = kind === 'blocklist' ? 'value' : 'email';
  const missing = !Object.values(mapping).includes(needed);

  return (
    <div className="max-w-3xl space-y-4 pb-10">
      <p className="text-sm text-neutral-600">
        Bring in a CSV export from another tool. Everything goes through the same checks as adding
        it by hand: blocked and unsubscribed people stay blocked.
      </p>
      <PillTabs
        label="What are you moving in"
        value={kind}
        items={KINDS}
        onChange={(next) => {
          setKind(next);
          reset();
        }}
      />
      {result ? (
        <Card className="space-y-2 p-4" role="status">
          <p className="font-semibold">
            {result.added} new {result.added === 1 ? SINGLE[kind] : WORD[kind]} added
            {result.existing ? `, ${result.existing} already there` : ''}.
          </p>
          <p className="text-sm text-neutral-600">
            {result.rows} rows read.
            {result.listName ? ` Leads are in the list “${result.listName}”.` : ''}
          </p>
          {result.invalid.length > 0 && (
            <ul className="text-sm text-error-600">
              {result.invalid.map((item) => (
                <li key={item.row}>
                  Row {item.row}: {item.reason}
                </li>
              ))}
              {result.moreInvalid > 0 && <li>{result.moreInvalid} more rows were not valid.</li>}
            </ul>
          )}
          <Button variant="ghost" onClick={reset}>
            Move in another file
          </Button>
        </Card>
      ) : !preview ? (
        <Card className="p-6 text-center">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white">
            <Upload size={15} aria-hidden /> Choose a CSV file
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                setCsv(text);
                setFileName(file.name);
                read.mutate({ kind, csv: text });
              }}
            />
          </label>
          <p className="mt-2 text-xs text-neutral-600">Up to 5,000 rows at a time.</p>
        </Card>
      ) : (
        <Card className="space-y-4 p-4">
          <p className="text-sm">
            <span className="font-semibold">{fileName}</span> · {preview.rowCount} rows
          </p>
          {preview.tooMany && (
            <p role="alert" className="text-sm text-error-600">
              This file has more than 5,000 rows. Split it and move in one part at a time.
            </p>
          )}
          <div className="space-y-2">
            {preview.headers.map((header) => (
              <div key={header} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_1fr]">
                <span className="truncate text-sm font-semibold">{header}</span>
                <span className="truncate text-xs text-neutral-600">
                  {preview.sample[0]?.[header] || '(empty)'}
                </span>
                <NativeSelect
                  aria-label={`Where ${header} goes`}
                  value={mapping[header] ?? 'skip'}
                  onChange={(event) => setMapping({ ...mapping, [header]: event.target.value })}
                >
                  <option value="skip">Skip this column</option>
                  {FIELDS[kind].map((field) => (
                    <option key={field.value} value={field.value}>
                      {field.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ))}
          </div>
          {kind === 'leads' && (
            <Field label="Add to a list (optional)" hint="Made if it does not exist yet.">
              <Input
                value={listName}
                maxLength={120}
                onChange={(event) => setListName(event.target.value)}
              />
            </Field>
          )}
          {missing && (
            <p role="alert" className="text-sm text-error-600">
              Choose the column that holds the{' '}
              {kind === 'blocklist' ? 'domains or addresses' : 'email address'}.
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="ghost" onClick={reset}>
              Choose another file
            </Button>
            <Button
              className="ml-auto"
              busy={run.isPending}
              disabled={missing || preview.tooMany}
              onClick={() => run.mutate()}
            >
              Move in {preview.rowCount} rows
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
