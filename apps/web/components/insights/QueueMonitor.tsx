'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { request } from '@/lib/api';
import { ago } from '@/lib/dates';
import type { QueueReport } from '@/lib/models';
import { Page } from '../shell/Page';
import { Empty, Load } from '../ui/feedback';
import { Badge, Card } from '../ui/primitives';

const REFRESH_MS = 15_000;
const NUM = 'px-3 py-3 text-right tabular-nums';

/**
 * The send queue per mailbox, straight from the database: scheduled for
 * later, due but waiting, sending now, failed recently, and the email that
 * has waited longest with the worker's last reason.
 */
export function QueueMonitor() {
  const query = useQuery<QueueReport>({
    queryKey: ['/queue'],
    queryFn: () => request('/api/queue'),
    refetchInterval: REFRESH_MS,
  });
  return (
    <Page
      title="Send Queue"
      help={[
        'Scheduled: emails planned for later.',
        'Waiting: due now, held back by pacing, an hourly limit or a paused campaign.',
        'Open an email to see its timeline.',
      ]}
    >
      <Load query={query}>
        {(report) =>
          report.mailboxes.length ? (
            <div className="space-y-4">
              <p className="text-sm text-neutral-600">
                Updated {ago(report.at)}. Refreshes every {REFRESH_MS / 1000} seconds. Failed counts
                the last {report.failedSinceDays} days.
              </p>
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="text-left text-xs text-neutral-600">
                    <tr className="border-b border-line/50">
                      <th className="px-4 py-3 font-medium">Mailbox</th>
                      <th className={`${NUM} font-medium`}>Scheduled</th>
                      <th className={`${NUM} font-medium`}>Waiting</th>
                      <th className={`${NUM} font-medium`}>Sending</th>
                      <th className={`${NUM} font-medium`}>Failed</th>
                      <th className="px-4 py-3 font-medium">Oldest waiting</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/40">
                    {report.mailboxes.map((row) => (
                      <tr key={row.id} className="align-top">
                        <td className="px-4 py-3">
                          <div className="font-medium">{row.displayName || row.email}</div>
                          {row.displayName && (
                            <div className="text-xs text-neutral-600">{row.email}</div>
                          )}
                          {!row.active && (
                            <div className="mt-1">
                              <Badge tone="warning">Paused</Badge>
                            </div>
                          )}
                        </td>
                        <td className={NUM}>{row.scheduled}</td>
                        <td className={NUM}>{row.waiting}</td>
                        <td className={NUM}>{row.sending}</td>
                        <td className={`${NUM} ${row.failed ? 'text-error-600' : ''}`}>
                          {row.failed}
                        </td>
                        <td className="px-4 py-3">
                          {row.oldestWaiting ? (
                            <Link
                              href={`/email/${row.oldestWaiting.id}`}
                              className="block hover:underline"
                            >
                              <span className="block">{row.oldestWaiting.recipient}</span>
                              <span className="block text-xs text-neutral-600">
                                Due {ago(row.oldestWaiting.scheduledAt)}
                                {row.oldestWaiting.reason ? ` · ${row.oldestWaiting.reason}` : ''}
                              </span>
                            </Link>
                          ) : (
                            <span className="text-neutral-600">Nothing waiting</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-line/50 font-medium">
                    <tr>
                      <td className="px-4 py-3">All mailboxes</td>
                      <td className={NUM}>{report.totals.scheduled}</td>
                      <td className={NUM}>{report.totals.waiting}</td>
                      <td className={NUM}>{report.totals.sending}</td>
                      <td className={NUM}>{report.totals.failed}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </Card>
            </div>
          ) : (
            <Empty
              title="No mailboxes yet"
              text="Connect an email account and its send queue shows here."
            />
          )
        }
      </Load>
    </Page>
  );
}
