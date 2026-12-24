'use client';
import { CircleAlert, CircleCheck, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { fullDateTime } from '@/lib/format';
import type { Preflight, SkipReason } from '@/lib/models';
import { Button, Card } from '../ui/primitives';

const REASONS: Record<SkipReason, string> = {
  suppressed: 'on the suppression list (unsubscribed, bounced or complained)',
  blocked_domain: 'at a blocked domain',
  invalid: 'not a valid address, or failed the email check',
  undeliverable: 'at a domain that cannot receive email',
  provider: 'at a mail host this campaign leaves out',
  duplicate: 'already in another running campaign',
  missing_variable: 'missing a value the email needs, with no fallback',
};

const SHOWN = 20;

/**
 * Preflight: who gets email 1, who is skipped and why, and when the campaign
 * ends. The numbers come from the same checks launch runs.
 */
export function PreflightCard({
  report,
  busy,
  onCheck,
}: {
  report: Preflight | null;
  busy: boolean;
  onCheck: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ok = report && !report.problems.length;
  return (
    <Card className="p-5" aria-busy={busy}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-semibold">
          {ok ? (
            <CircleCheck size={16} className="text-success-600" aria-hidden />
          ) : (
            <CircleAlert size={16} className="text-warning-600" aria-hidden />
          )}
          Preflight
        </h3>
        <Button variant="ghost" busy={busy} onClick={onCheck}>
          <RefreshCw size={14} aria-hidden /> Check again
        </Button>
      </div>
      {!report ? (
        <p className="text-sm text-neutral-600">{busy ? 'Checking…' : 'Not checked yet.'}</p>
      ) : (
        <div className="space-y-3 text-sm">
          <p>
            {report.waiting === 0 ? (
              'No lead is waiting for the first email.'
            ) : (
              <>
                <b>{report.eligible.toLocaleString()}</b> of {report.waiting.toLocaleString()}{' '}
                waiting leads will get email 1.
                {report.skippedTotal > 0 &&
                  ` ${report.skippedTotal.toLocaleString()} will be skipped.`}
              </>
            )}
          </p>
          {report.skippedTotal > 0 && (
            <div>
              <ul className="space-y-0.5 text-neutral-700">
                {(Object.entries(report.skippedByReason) as Array<[SkipReason, number]>).map(
                  ([reason, count]) => (
                    <li key={reason}>
                      {count.toLocaleString()} {count === 1 ? 'lead is' : 'leads are'}{' '}
                      {REASONS[reason]}.
                    </li>
                  ),
                )}
              </ul>
              {report.skippedByReason.missing_variable && (
                <p className="mt-1 text-xs text-neutral-600">
                  Add a fallback to send them anyway, for example{' '}
                  <code className="rounded bg-panel px-1">{'{{firstName|there}}'}</code>.
                </p>
              )}
              <button
                type="button"
                className="mt-2 text-xs font-medium text-primary-700 hover:underline"
                aria-expanded={open}
                onClick={() => setOpen((value) => !value)}
              >
                {open ? 'Hide skipped leads' : 'Show skipped leads'}
              </button>
              {open && (
                <ul className="mt-2 max-h-60 space-y-1 overflow-auto rounded-lg bg-panel p-3 text-xs">
                  {report.skipped.slice(0, SHOWN).map((row) => (
                    <li key={row.campaignLeadId}>
                      <b className="font-medium">{row.email}</b>{' '}
                      <span className="text-neutral-600">
                        {row.message.replace(/^Skipped: /, '')}
                      </span>
                    </li>
                  ))}
                  {report.skippedTotal > SHOWN && (
                    <li className="text-neutral-600">
                      And {(report.skippedTotal - SHOWN).toLocaleString()} more.
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}
          {report.firstSendAt && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-neutral-700">
              <dt className="text-neutral-600">First email</dt>
              <dd>{fullDateTime(report.firstSendAt)}</dd>
              {report.lastFirstSendAt && report.lastFirstSendAt !== report.firstSendAt && (
                <>
                  <dt className="text-neutral-600">Last first email</dt>
                  <dd>{fullDateTime(report.lastFirstSendAt)}</dd>
                </>
              )}
              {report.estimatedFinishAt && (
                <>
                  <dt className="text-neutral-600">Estimated end</dt>
                  <dd>
                    {fullDateTime(report.estimatedFinishAt)}
                    <span className="block text-xs text-neutral-600">
                      If every lead gets every step and no reply stops them.
                    </span>
                  </dd>
                </>
              )}
            </dl>
          )}
          {report.hosts && report.eligible > 0 && (
            <p className="text-neutral-700">
              Mail hosts of the leads who get email:{' '}
              {[
                report.hosts.google && `${report.hosts.google.toLocaleString()} Google`,
                report.hosts.microsoft && `${report.hosts.microsoft.toLocaleString()} Microsoft`,
                report.hosts.other && `${report.hosts.other.toLocaleString()} other`,
                report.hosts.unknown &&
                  `${report.hosts.unknown.toLocaleString()} not checked in time`,
              ]
                .filter(Boolean)
                .join(', ')}
              .
              {report.hosts.gateways.length > 0 && (
                <span className="block text-xs text-neutral-600">
                  Behind a security gateway:{' '}
                  {report.hosts.gateways.map((row) => `${row.name} ${row.leads}`).join(', ')}.
                </span>
              )}
            </p>
          )}
          {report.mailboxes.length > 0 && (
            <ul className="space-y-1">
              {report.mailboxes.flatMap((mailbox) =>
                mailbox.problems.map((problem) => (
                  <li key={`${mailbox.id}${problem}`} className="text-warning-700">
                    {mailbox.email}: {problem}
                  </li>
                )),
              )}
            </ul>
          )}
          {[...report.problems, ...report.warnings].map((text) => (
            <p key={text} className="text-warning-700">
              {text}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}
