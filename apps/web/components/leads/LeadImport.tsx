'use client';
import { Upload } from 'lucide-react';
import Papa from 'papaparse';
import { type DragEvent, useRef, useState } from 'react';
import { toast } from 'sonner';
import { countOf } from '@/lib/format';
import { cn } from '@/lib/cn';
import {
  type ColumnMap,
  download,
  LEAD_FIELDS,
  type LeadRow,
  mapColumns,
  SAMPLE_CSV,
  toLeadRows,
} from '@/lib/leadCsv';
import { useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, NativeSelect } from '../ui/primitives';

/** The API reads up to 2 MB per request, so a big file goes up in parts. */
const CHUNK = 500;
const MAX_ROWS = 50_000;

/** Drop a CSV, check the columns, then import. `upload` stores one part. */
export function LeadImport({
  upload,
  onDone,
  className,
}: {
  upload: (rows: LeadRow[]) => Promise<{ skipped: number; merged?: number }>;
  onDone?: () => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [map, setMap] = useState<ColumnMap>({});
  const [sent, setSent] = useState(0);

  function read(file?: File) {
    if (!file) return;
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (header) => header.trim(),
      complete: ({ data, meta }) => {
        const headers = (meta.fields ?? []).filter(Boolean);
        if (!data.length || !headers.length) return toast.error('This file has no rows.');
        if (data.length > MAX_ROWS) {
          return toast.error(`Use a file with up to ${MAX_ROWS.toLocaleString()} rows.`);
        }
        setMap(mapColumns(headers));
        setRows(data);
      },
      error: () => toast.error('This file could not be read.'),
    });
  }
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    read(event.dataTransfer.files[0]);
  };
  const run = useAction(
    async () => {
      const leads = toLeadRows(rows, map);
      let skipped = 0;
      let merged = 0;
      setSent(0);
      for (let start = 0; start < leads.length; start += CHUNK) {
        const part = leads.slice(start, start + CHUNK);
        const result = await upload(part);
        skipped += result.skipped;
        merged += result.merged ?? 0;
        setSent(start + part.length);
      }
      return { imported: leads.length - skipped - merged, skipped, merged };
    },
    {
      success: ({ imported, skipped, merged }) =>
        `${countOf(imported, 'lead')} imported${merged ? `, ${countOf(merged, 'repeated row')} merged` : ''}${skipped ? `, ${skipped.toLocaleString()} rows skipped` : ''}.`,
      onSuccess: () => {
        setRows([]);
        onDone?.();
      },
    },
  );
  const ready = Object.values(map).includes('email');

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          'flex h-40 w-full flex-col items-center justify-center rounded-xl border border-dashed border-neutral-400 transition-colors duration-200 hover:border-primary-500 hover:bg-primary-50',
          over && 'border-primary-500 bg-primary-50',
        )}
      >
        <Upload size={20} className="mb-3 text-neutral-600" aria-hidden />
        <span className="font-semibold text-neutral-700">Drag & Drop CSV file here</span>
        <span className="text-xs text-neutral-500">Upload from your system, choose file</span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".csv,.txt,text/csv"
        aria-label="Choose a CSV file"
        className="hidden"
        onChange={(event) => {
          read(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <button
        type="button"
        className="mt-2 ml-auto block text-sm text-primary-600 hover:underline"
        onClick={() => download('sample-leads.csv', SAMPLE_CSV)}
      >
        View Sample CSV File
      </button>
      <Modal
        open={rows.length > 0}
        onClose={() => !run.isPending && setRows([])}
        title={`Import ${countOf(rows.length, 'row')}`}
        description="Check what each column means."
        className="max-w-xl"
        footer={
          <>
            {!ready && (
              <span className="mr-auto text-sm text-error-600">Choose the email column.</span>
            )}
            <Button variant="ghost" disabled={run.isPending} onClick={() => setRows([])}>
              Cancel
            </Button>
            <Button disabled={!ready} busy={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? `${Math.round((sent / rows.length) * 100)}%` : 'Import Leads'}
            </Button>
          </>
        }
      >
        <ul className="space-y-2">
          {Object.entries(map).map(([header, field]) => (
            <li key={header} className="grid grid-cols-2 items-center gap-3">
              <span className="min-w-0">
                <b className="block truncate">{header}</b>
                <span className="block truncate text-xs text-neutral-600">
                  {rows.find((row) => row[header])?.[header] ?? 'Empty'}
                </span>
              </span>
              <NativeSelect
                aria-label={`Field for ${header}`}
                value={field}
                onChange={(event) =>
                  setMap((value) => ({ ...value, [header]: event.target.value }))
                }
              >
                {LEAD_FIELDS.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </NativeSelect>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
