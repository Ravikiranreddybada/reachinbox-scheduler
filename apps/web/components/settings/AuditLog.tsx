'use client';
import { useState } from 'react';
import { ago } from '@/lib/dates';
import type { AuditEntry } from '@/lib/models';
import { useApi } from '@/lib/query';
import { Empty, Load, Pager } from '../ui/feedback';
import { Badge } from '../ui/primitives';

const LIMIT = 50;

/** "campaign.leads.remove" reads as "Campaign: leads remove". */
function describe(action: string) {
  const [resource = '', ...rest] = action.split('.');
  const thing = resource.replace(/_/g, ' ');
  return `${thing.charAt(0).toUpperCase()}${thing.slice(1)}: ${rest.join(' ').replace(/_/g, ' ')}`;
}

function detailText(details: Record<string, unknown>) {
  return Object.entries(details)
    .filter(([key]) => key !== 'memberId')
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join(' · ');
}

/** Who changed what in this workspace. The server only answers the owner and admins. */
export function AuditLog() {
  const [page, setPage] = useState(1);
  const query = useApi<{ total: number; items: AuditEntry[] }>('/audit-log', {
    page,
    limit: LIMIT,
  });
  return (
    <Load query={query}>
      {({ total, items }) =>
        items.length ? (
          <>
            <p className="mb-3 text-sm text-neutral-600">
              Changes to campaigns, mailboxes, members, keys, webhooks and settings in this
              workspace, newest first.
            </p>
            <ul className="divide-y divide-line/40 rounded-xl bg-panel">
              {items.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-baseline gap-x-3 px-4 py-3 text-sm"
                >
                  <b className="font-semibold">{describe(row.action)}</b>
                  {detailText(row.details) && (
                    <span className="text-neutral-600">{detailText(row.details)}</span>
                  )}
                  <span className="ml-auto flex items-center gap-2 text-xs text-neutral-600">
                    {row.viaApiKey && <Badge>API key</Badge>}
                    {row.actor ? row.actor.email : 'Deleted account'} · {ago(row.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
            <Pager page={page} limit={LIMIT} total={total} onPage={setPage} />
          </>
        ) : (
          <Empty title="No changes yet" text="Changes people make in this workspace show here." />
        )
      }
    </Load>
  );
}
