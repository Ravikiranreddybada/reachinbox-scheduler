'use client';
import { useQueryClient } from '@tanstack/react-query';
import { BookOpen, ChevronDown } from 'lucide-react';
import { motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { MdWorkspaces } from 'react-icons/md';
import type { Workspace } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useApp } from '../AppProvider';
import { Menu, Popover } from '../ui/overlay';
import { MobileMenu } from './Shell';

function WorkspaceSwitcher() {
  const client = useQueryClient();
  const router = useRouter();
  const { reloadUser, refresh } = useApp();
  const { data } = useApi<{ activeId: string; items: Workspace[] }>('/workspaces');
  const change = useAction((id: string) => send('POST', `/workspaces/${id}/switch`), {
    onSuccess: () => {
      // Each workspace has its own data, so nothing from the old one may stay on screen.
      client.removeQueries();
      void reloadUser();
      refresh();
      router.push('/home');
    },
  });
  const active = data?.items.find((item) => item.id === data.activeId);
  return (
    <>
      <Menu
        trigger={
          <button
            type="button"
            className="flex h-8 max-w-44 items-center gap-1.5 rounded-lg bg-panel px-3 text-sm font-medium transition-colors hover:bg-neutral-200"
          >
            <MdWorkspaces size={14} className="shrink-0" aria-hidden />
            <span className="truncate">{active?.name ?? 'My Workspace'}</span>
            <ChevronDown size={14} className="shrink-0" aria-hidden />
          </button>
        }
        items={[
          ...(data?.items ?? []).map((item) => ({
            label: item.name,
            active: item.id === data?.activeId,
            onSelect: () => item.id !== data?.activeId && change.mutate(item.id),
          })),
          { label: 'Manage workspaces', onSelect: () => router.push('/settings/workspace') },
        ]}
      />
      {active?.role === 'VIEWER' && (
        <span
          title="Your role here is Viewer. You can look at everything but not change or send."
          className="rounded-full bg-warning-100 px-2.5 py-1 text-xs font-semibold text-warning-700"
        >
          View only
        </span>
      )}
    </>
  );
}

function Help({ steps }: { steps: string[] }) {
  return (
    <Popover
      align="start"
      className="w-80"
      trigger={
        <button
          type="button"
          className="hidden h-7 items-center gap-1.5 rounded-full bg-panel px-3 text-xs text-neutral-700 transition-colors hover:bg-neutral-200 sm:flex"
        >
          <BookOpen size={13} aria-hidden /> How does this work?
          <ChevronDown size={12} aria-hidden />
        </button>
      }
    >
      <ol className="space-y-3">
        {steps.map((step, index) => (
          <li key={step} className="flex gap-3 text-sm">
            <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary-100 text-xs font-bold text-primary-700">
              {index + 1}
            </span>
            {step}
          </li>
        ))}
      </ol>
    </Popover>
  );
}

/** Header and body of one screen. */
export function Page({
  title,
  help,
  lead,
  children,
}: {
  title: ReactNode;
  help?: string[];
  /** Shown before the title, for example a back button. */
  lead?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="sticky top-0 z-20 mb-4 flex h-14 items-center gap-2.5 border-b border-line/70 bg-canvas px-1 md:h-13">
        <MobileMenu />
        {lead}
        <h1 className="min-w-0 truncate text-lg font-semibold tracking-tight">{title}</h1>
        {help && <Help steps={help} />}
        <div className="ml-auto">
          <WorkspaceSwitcher />
        </div>
      </header>
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0, 0, 0.2, 1] }}
        className="px-1"
      >
        {children}
      </motion.div>
    </>
  );
}
