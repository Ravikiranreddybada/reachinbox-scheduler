'use client';
import { useQuery } from '@tanstack/react-query';
import {
  Ban,
  BookOpen,
  CircleUserRound,
  Inbox,
  FileText,
  History,
  PackageOpen,
  type LucideIcon,
  Puzzle,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { request } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Page } from '../shell/Page';

const ITEMS: Array<{ href: string; label: string; Icon: LucideIcon }> = [
  { href: '/settings/account', label: 'Account Settings', Icon: CircleUserRound },
  { href: '/settings/global', label: 'Global Settings', Icon: SlidersHorizontal },
  { href: '/settings/workspace', label: 'Workspaces', Icon: Users },
  { href: '/settings/integration', label: 'Integrations', Icon: Puzzle },
  { href: '/settings/onebox', label: 'Onebox and Pipeline', Icon: Inbox },
  { href: '/settings/knowledge', label: 'Knowledge Base', Icon: BookOpen },
  { href: '/settings/templates', label: 'Templates', Icon: FileText },
  { href: '/settings/blocklist', label: 'Blocklist', Icon: Ban },
  { href: '/settings/move-in', label: 'Move In', Icon: PackageOpen },
  { href: '/settings/audit-log', label: 'Audit Log', Icon: History },
];

/** Which build is live. The web and the API are deployed apart, so both are named. */
function Version() {
  const server = useQuery<{ version?: { commit: string; builtAt: string | null } }>({
    queryKey: ['health'],
    queryFn: () => request('/health'),
  }).data?.version;
  return (
    <p className="mt-6 text-xs text-neutral-500">
      Version: web {process.env.NEXT_PUBLIC_COMMIT || 'unknown'}
      {server &&
        `, server ${server.commit}${server.builtAt ? ` (built ${new Date(server.builtAt).toLocaleString()})` : ''}`}
    </p>
  );
}

/** The settings menu stays in place while the page on the right changes. */
export function SettingsFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <Page title="Settings">
      <div className="-mt-2 flex flex-col gap-4 md:flex-row">
        <nav
          aria-label="Settings"
          className="flex shrink-0 gap-1 overflow-x-auto rounded-xl bg-panel p-2 md:sticky md:top-15 md:h-[calc(100dvh-4.75rem)] md:w-60 md:flex-col md:p-3"
        >
          {ITEMS.map(({ href, label, Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={path === href ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm whitespace-nowrap text-neutral-600 transition-colors hover:bg-neutral-200 hover:text-ink',
                path === href && 'bg-neutral-200 font-semibold text-ink',
              )}
            >
              <Icon size={15} aria-hidden /> {label}
            </Link>
          ))}
        </nav>
        <div className="min-w-0 flex-1 pb-8">
          {children}
          <Version />
        </div>
      </div>
    </Page>
  );
}

export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mb-8">
    <h2 className="mb-4 border-b border-line/70 pb-2.5 text-base font-semibold">{title}</h2>
    {children}
  </section>
);
