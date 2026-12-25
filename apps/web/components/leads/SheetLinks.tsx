'use client';
import { FileSpreadsheet, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ago } from '@/lib/dates';
import { send, useAction, useApi } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Badge, Button, Field, IconButton, Input, NativeSelect } from '../ui/primitives';

interface LeadSheet {
  id: string;
  url: string;
  listId: string | null;
  refreshHours: number | null;
  nextRefreshAt: string | null;
  lastRunAt: string | null;
  lastStatus: '' | 'running' | 'ok' | 'failed';
  lastAdded: number;
  lastUpdated: number;
  lastSkipped: number;
  lastError: string;
}
const EVERY = [6, 12, 24, 48, 168];

/** Google Sheets that feed this list. A refresh adds and updates leads; it never deletes one. */
export function SheetLinks({ listId }: { listId: string }) {
  const query = useApi<{ items: LeadSheet[]; minRefreshHours: number }>('/lead-sheets');
  const sheets = (query.data?.items ?? []).filter((item) => item.listId === listId);
  const min = query.data?.minRefreshHours ?? 6;
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [hours, setHours] = useState('');
  const connect = useAction(
    () =>
      send('POST', '/lead-sheets', {
        url: url.trim(),
        listId,
        refreshHours: hours ? Number(hours) : null,
      }),
    {
      success: 'Sheet connected. It is being read now.',
      onSuccess: () => {
        setUrl('');
        setOpen(false);
      },
    },
  );
  const refresh = useAction((id: string) => send('POST', `/lead-sheets/${id}/refresh`), {
    success: 'Refreshing the sheet.',
  });
  const change = useAction(
    ({ id, refreshHours }: { id: string; refreshHours: number | null }) =>
      send('PATCH', `/lead-sheets/${id}`, { refreshHours }),
    { success: 'Refresh time saved.' },
  );
  const remove = useAction((id: string) => send('DELETE', `/lead-sheets/${id}`), {
    success: 'Sheet disconnected. Its leads stay.',
  });
  const choices = EVERY.filter((value) => value >= min);
  return (
    <>
      {sheets.map((item) => (
        <div
          key={item.id}
          className="order-last flex basis-full flex-wrap items-center gap-2 rounded-xl bg-panel px-3 py-2 text-sm"
        >
          <FileSpreadsheet size={15} aria-hidden />
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="max-w-xs truncate text-primary-600"
          >
            Google Sheet
          </a>
          {item.lastStatus === 'failed' ? (
            <Badge tone="error">Failed</Badge>
          ) : item.lastStatus === 'running' ? (
            <Badge>Reading…</Badge>
          ) : item.lastRunAt ? (
            <span className="text-neutral-600">
              {ago(item.lastRunAt)}: {item.lastAdded} new, {item.lastUpdated} updated
              {item.lastSkipped ? `, ${item.lastSkipped} rows without a valid email` : ''}
            </span>
          ) : (
            <Badge>Waiting</Badge>
          )}
          {item.lastError && <span className="text-xs text-error-600">{item.lastError}</span>}
          <NativeSelect
            aria-label="Refresh"
            className="ml-auto h-8 w-40 text-xs"
            value={item.refreshHours ?? ''}
            onChange={(event) =>
              change.mutate({
                id: item.id,
                refreshHours: event.target.value ? Number(event.target.value) : null,
              })
            }
          >
            <option value="">Refresh by hand</option>
            {choices.map((value) => (
              <option key={value} value={value}>
                Every {value < 48 ? `${value} hours` : `${value / 24} days`}
              </option>
            ))}
          </NativeSelect>
          <IconButton label="Refresh now" onClick={() => refresh.mutate(item.id)}>
            <RefreshCw size={14} />
          </IconButton>
          <IconButton label="Disconnect sheet" onClick={() => remove.mutate(item.id)}>
            <Trash2 size={14} />
          </IconButton>
        </div>
      ))}
      <Button variant="panel" onClick={() => setOpen(true)}>
        <FileSpreadsheet size={15} aria-hidden /> Google Sheet
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Import from Google Sheets"
        description="Share the sheet as “Anyone with the link can view”, then paste the link. The first row holds the column names. A refresh adds and updates leads and never deletes one."
        footer={
          <Button busy={connect.isPending} disabled={!url.trim()} onClick={() => connect.mutate()}>
            Connect
          </Button>
        }
      >
        <div className="space-y-4">
          <Field label="Share link">
            <Input
              value={url}
              placeholder="https://docs.google.com/spreadsheets/d/…"
              onChange={(event) => setUrl(event.target.value)}
            />
          </Field>
          <Field label="Refresh">
            <NativeSelect value={hours} onChange={(event) => setHours(event.target.value)}>
              <option value="">By hand only</option>
              {choices.map((value) => (
                <option key={value} value={value}>
                  Every {value < 48 ? `${value} hours` : `${value / 24} days`}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
      </Modal>
    </>
  );
}
