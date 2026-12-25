'use client';
import { FlaskConical } from 'lucide-react';
import Link from 'next/link';
import { useApi } from '@/lib/query';

/** True when the server's shared account only captures mail. */
export function useTestMode(): boolean {
  return useApi<{ testMode: boolean }>('/settings').data?.testMode ?? false;
}

/** Says plainly that an email goes nowhere. Show it only when that is true. */
export function TestModeBar({
  text = 'Test mode: this email reaches nobody.',
  previewUrl,
}: {
  text?: string;
  previewUrl?: string | null;
}) {
  return (
    <div
      role="status"
      className="my-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning-300 bg-warning-50 px-4 py-3 text-sm"
    >
      <FlaskConical size={16} className="shrink-0 text-warning-600" aria-hidden />
      <b className="font-semibold">{text}</b>
      {previewUrl && (
        <a href={previewUrl} target="_blank" rel="noreferrer" className="underline">
          See the test copy
        </a>
      )}
      <Link href="/email-accounts" className="underline">
        Connect a mailbox to send for real
      </Link>
    </div>
  );
}
