'use client';
import {
  AlarmClock,
  Bell,
  CircleCheck,
  type LucideIcon,
  MailOpen,
  TriangleAlert,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { ago } from '@/lib/dates';
import { send, useAction, useApi } from '@/lib/query';
import { Page } from '../shell/Page';
import { Load } from '../ui/feedback';
import { Button, PillTabs } from '../ui/primitives';

interface Notice {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}
const iconOf = (type: string): LucideIcon => {
  if (type.includes('reply')) return MailOpen;
  if (type.includes('reminder')) return AlarmClock;
  if (type.includes('paused') || type.includes('failed')) return TriangleAlert;
  if (type.includes('completed')) return CircleCheck;
  return Bell;
};

export function NotificationList({ onOpen }: { onOpen?: () => void }) {
  const router = useRouter();
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const query = useApi<{ items: Notice[]; unread: number }>('/notifications');
  const read = useAction((ids?: string[]) =>
    send('POST', '/notifications/read', ids ? { ids } : {}),
  );
  const open = (item: Notice) => {
    if (!item.readAt) read.mutate([item.id]);
    if (!item.href) return;
    router.push(item.href);
    onOpen?.();
  };
  return (
    <Load query={query}>
      {({ items, unread }) => {
        const shown = tab === 'all' ? items : items.filter((item) => !item.readAt);
        return (
          <div className="mx-auto max-w-3xl">
            <div className="mb-3 flex items-center justify-between">
              <PillTabs
                label="All or unread"
                value={tab}
                onChange={setTab}
                items={[
                  { value: 'all', label: 'All' },
                  { value: 'unread', label: `Unread${unread ? ` (${unread})` : ''}` },
                ]}
              />
              <Button
                variant="ghost"
                disabled={!unread}
                busy={read.isPending}
                onClick={() => read.mutate(undefined)}
              >
                Mark all as read
              </Button>
            </div>
            <ul>
              {shown.map((item, index) => {
                const Icon = iconOf(item.type);
                return (
                  <motion.li
                    key={item.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index, 12) * 0.03 }}
                    className="border-b border-line/40"
                  >
                    <button
                      type="button"
                      onClick={() => open(item)}
                      className="flex w-full items-start gap-3 rounded-lg px-3 py-3.5 text-left transition-colors hover:bg-panel"
                    >
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-panel text-neutral-700">
                        <Icon size={16} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1 text-sm">
                        <span className={cn('block', !item.readAt && 'font-semibold')}>
                          {item.title}
                        </span>
                        <span className="block truncate text-neutral-600">{item.body}</span>
                      </span>
                      <span className="flex items-center gap-2 text-xs whitespace-nowrap text-neutral-500">
                        {ago(item.createdAt)}
                        {!item.readAt && (
                          <span className="size-2 rounded-full bg-[#2a6bef]">
                            <span className="sr-only">Unread</span>
                          </span>
                        )}
                      </span>
                    </button>
                  </motion.li>
                );
              })}
            </ul>
            {!shown.length && (
              <div className="flex flex-col items-center py-24 text-center">
                <Bell size={26} className="mb-3" aria-hidden />
                <b>You&apos;re all set</b>
                <p className="mt-1 max-w-64 text-sm text-neutral-600">
                  New replies, campaign changes and reminders will show here.
                </p>
              </div>
            )}
          </div>
        );
      }}
    </Load>
  );
}

export function NotificationsScreen() {
  return (
    <Page title="Notifications">
      <NotificationList />
    </Page>
  );
}
