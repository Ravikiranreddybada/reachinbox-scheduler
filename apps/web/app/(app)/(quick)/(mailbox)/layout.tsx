'use client';
import { PenLine } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useApp } from '@/components/AppProvider';
import { Page } from '@/components/shell/Page';
import { buttonClass } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';

export default function MailboxLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { stats } = useApp();
  const tabs = [
    { href: '/scheduled', label: 'Scheduled Emails', count: stats.scheduled + stats.processing },
    { href: '/sent', label: 'Sent Emails', count: stats.sent + stats.failed },
  ];
  return (
    <Page
      title="Quick Send"
      help={[
        'Write one email and send it to a list of people.',
        'Choose a start time, a delay between emails, and an hourly limit.',
        'Scheduled emails stay in the queue, even after a restart.',
      ]}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
        <nav aria-label="Mailbox" className="flex gap-1 rounded-xl bg-panel p-1">
          {tabs.map(({ href, label, count }) => {
            const active = pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                  active ? 'bg-canvas text-ink' : 'text-neutral-500 hover:text-ink',
                )}
              >
                {label} <span className="ml-1 text-neutral-500">{count.toLocaleString()}</span>
              </Link>
            );
          })}
        </nav>
        <Link href="/compose" className={buttonClass()}>
          <PenLine size={15} aria-hidden /> Compose New Email
        </Link>
      </div>
      {children}
    </Page>
  );
}
