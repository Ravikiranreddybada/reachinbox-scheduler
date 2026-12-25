'use client';
import { Dialog } from 'radix-ui';
import { LogOut, Menu as MenuIcon, Moon, Sun, X } from 'lucide-react';
import { motion } from 'motion/react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type MouseEvent, useEffect, useState } from 'react';
import { request } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { Account } from '@/lib/models';
import { send, useApi } from '@/lib/query';
import { useApp } from '../AppProvider';
import { Avatar } from '../Avatar';
import { Logo, LogoTile } from '../Logo';
import { NotificationList } from '../insights/NotificationsScreen';
import { Modal, Popover } from '../ui/overlay';
import { FOOT_NAV, isActive, MAIN_NAV, type NavItem } from './nav';
import { useEdgeReveal } from './useEdgeReveal';

const useUnread = () => useApi<{ unread: number }>('/notifications').data?.unread ?? 0;

/** The bell opens a window over the page. A click with a key still opens the full page. */
const asWindow = (open: () => void) => (event: MouseEvent) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  open();
};

interface RailLinkProps {
  item: NavItem;
  badge?: number;
  onClick?: (event: MouseEvent) => void;
}
function RailLink({ item, badge, onClick }: RailLinkProps) {
  const active = isActive(item, usePathname());
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-label={badge ? `${item.label}, ${badge} new` : item.label}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex h-10 min-w-10 shrink-0 items-center justify-center gap-3 rounded-lg transition-colors duration-200 md:pointer-fine:justify-start md:pointer-fine:px-3',
        active ? 'font-semibold text-ink' : 'text-neutral-700 hover:bg-canvas/50 hover:text-ink',
      )}
    >
      {active && (
        <motion.span
          layoutId="rail"
          className="absolute inset-0 rounded-lg bg-canvas"
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        />
      )}
      <item.Icon size={19} className="relative shrink-0" aria-hidden />
      <span className="relative hidden truncate md:pointer-fine:block">{item.label}</span>
      {Boolean(badge) && (
        <span className="absolute top-1.5 left-6 size-2 rounded-full bg-[#e21b29] md:pointer-fine:left-7" />
      )}
    </Link>
  );
}

/** On a new device there is no stored theme yet, so the saved one is used. */
function useSavedTheme() {
  const { setTheme } = useTheme();
  useEffect(() => {
    if (localStorage.getItem('theme')) return;
    request('/api/account')
      .then(({ settings }: Account) => setTheme(settings.theme))
      .catch(() => undefined); // The default theme stays.
  }, [setTheme]);
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const light = resolvedTheme === 'light';
  const change = () => {
    const theme = light ? 'dark' : 'light';
    setTheme(theme);
    // The choice is applied already. The saved copy only helps on another device.
    void send('PATCH', '/account', { settings: { theme } }).catch(() => undefined);
  };
  return (
    <button
      type="button"
      role="switch"
      aria-checked={light}
      aria-label="Light mode"
      onClick={change}
      className="flex h-6 w-14 items-center rounded-full bg-[#2a6bef] p-0.5"
    >
      <motion.span
        layout
        className={cn(
          'grid h-5 w-7 place-items-center rounded-full bg-white text-black',
          light && 'ml-auto',
        )}
      >
        {light ? <Sun size={12} /> : <Moon size={12} />}
      </motion.span>
    </button>
  );
}

function ProfileMenu() {
  const { user, signOut } = useApp();
  return (
    <Popover
      align="start"
      className="w-60 space-y-1 p-3"
      trigger={
        <button
          type="button"
          aria-label="Your profile"
          className="flex items-center gap-3 rounded-full md:pointer-fine:w-full md:pointer-fine:rounded-lg md:pointer-fine:p-1"
        >
          <Avatar name={user.name} src={user.avatarUrl} size={36} />
          <span className="hidden truncate md:pointer-fine:block">{user.name}</span>
        </button>
      }
    >
      <div className="min-w-0 border-b border-line/60 px-2 pb-2">
        <p className="truncate font-semibold">{user.name}</p>
        <p className="truncate text-xs text-neutral-600">{user.email}</p>
      </div>
      <div className="flex items-center justify-between px-2 py-2">
        Light Mode <ThemeToggle />
      </div>
      <button
        type="button"
        onClick={() => void signOut()}
        className="flex w-full items-center justify-between rounded-lg px-2 py-2 hover:bg-neutral-200"
      >
        Logout <LogOut size={15} aria-hidden />
      </button>
    </Popover>
  );
}

/**
 * Desktop with a mouse: hidden off the left edge until the pointer or keyboard focus reaches it.
 * Wider touch screens have no hover, so they keep a narrow icon rail that is always there.
 */
function Sidebar({ onNotices }: { onNotices: (event: MouseEvent) => void }) {
  const unread = useUnread();
  const { open, hover } = useEdgeReveal();
  return (
    <>
      <div
        {...hover}
        aria-hidden
        data-testid="sidebar-edge"
        className="fixed inset-y-0 left-0 z-30 hidden w-3 md:pointer-fine:block"
      />
      <aside
        {...hover}
        aria-label="Main"
        data-sidebar
        data-open={open}
        className="sticky top-2 my-2 ml-2 hidden h-[calc(100dvh-16px)] w-16 shrink-0 flex-col items-center overflow-y-auto rounded-2xl bg-rail py-2.5 [scrollbar-width:none] md:flex md:pointer-fine:fixed md:pointer-fine:left-0 md:pointer-fine:z-40 md:pointer-fine:w-60 md:pointer-fine:-translate-x-[calc(100%+8px)] md:pointer-fine:items-stretch md:pointer-fine:px-2 md:pointer-fine:transition-[translate,box-shadow] md:pointer-fine:duration-200 md:pointer-fine:ease-out motion-reduce:transition-none data-[open=true]:translate-x-0 data-[open=true]:shadow-2xl has-[:focus-visible]:translate-x-0 has-[[data-state=open]]:translate-x-0"
      >
        <Link
          href="/home"
          aria-label="SupMail home"
          className="mb-2.5 flex shrink-0 items-center gap-3 md:pointer-fine:px-1"
        >
          <LogoTile />
          <Logo className="hidden h-5 md:pointer-fine:block" />
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {MAIN_NAV.map((item) => (
            <RailLink key={item.href} item={item} />
          ))}
        </nav>
        <div className="mt-auto flex flex-col items-center gap-1 pt-3 md:pointer-fine:items-stretch">
          {FOOT_NAV.map((item) => (
            <RailLink
              key={item.href}
              item={item}
              {...(item.href === '/notifications' ? { badge: unread, onClick: onNotices } : {})}
            />
          ))}
          <div className="mt-1">
            <ProfileMenu />
          </div>
        </div>
      </aside>
    </>
  );
}

/** Phone: five main screens at the bottom. */
function TabBar({ onNotices }: { onNotices: (event: MouseEvent) => void }) {
  const path = usePathname();
  const unread = useUnread();
  return (
    <nav
      aria-label="Shortcuts"
      className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-line/60 bg-panel px-1 pt-2 pb-[max(8px,env(safe-area-inset-bottom))] md:hidden"
    >
      {[...MAIN_NAV, ...FOOT_NAV]
        .filter((item) => item.tabBar)
        .map((item) => (
          <Link
            key={item.href}
            href={item.href}
            onClick={item.href === '/notifications' ? onNotices : undefined}
            aria-label={item.label}
            aria-current={isActive(item, path) ? 'page' : undefined}
            className={cn(
              'relative grid h-11 w-14 place-items-center rounded-2xl text-neutral-500 transition-colors',
              isActive(item, path) && 'bg-primary-50 text-ink',
            )}
          >
            <item.Icon size={22} aria-hidden />
            {item.href === '/notifications' && unread > 0 && (
              <span className="absolute top-2 right-3 size-2 rounded-full bg-[#e21b29]" />
            )}
          </Link>
        ))}
    </nav>
  );
}

/** Phone: the full menu behind the header button. */
export function MobileMenu() {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const { user, signOut } = useApp();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger aria-label="Open menu" className="-ml-1 rounded-lg p-1 md:hidden">
        <MenuIcon size={22} />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#01081166] backdrop-blur-sm data-[state=open]:animate-[fade-in_.2s]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col overflow-y-auto bg-panel p-4 data-[state=open]:animate-[drawer-in_.3s_cubic-bezier(.22,1,.36,1)]"
        >
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="sr-only">Menu</Dialog.Title>
            <Logo className="h-5" />
            <Dialog.Close aria-label="Close menu" className="p-1">
              <X size={20} />
            </Dialog.Close>
          </div>
          <nav aria-label="All screens" className="flex flex-col gap-1">
            {[...MAIN_NAV, ...FOOT_NAV].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2.5 text-neutral-700',
                  isActive(item, path) && 'bg-canvas font-semibold text-ink',
                )}
              >
                <item.Icon size={18} aria-hidden /> {item.label}
              </Link>
            ))}
          </nav>
          <div className="mt-auto space-y-3 border-t border-line/60 pt-4">
            <div className="flex items-center gap-3">
              <Avatar name={user.name} src={user.avatarUrl} size={36} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{user.name}</p>
                <p className="truncate text-xs text-neutral-600">{user.email}</p>
              </div>
            </div>
            <div className="flex items-center justify-between">
              Light Mode <ThemeToggle />
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex w-full items-center justify-between"
            >
              Logout <LogOut size={15} aria-hidden />
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  useSavedTheme();
  const [notices, setNotices] = useState(false);
  const openNotices = asWindow(() => setNotices(true));
  return (
    <div className="flex min-h-dvh">
      <Sidebar onNotices={openNotices} />
      <main className="min-w-0 flex-1 px-3 pb-24 md:px-3 md:pb-3">{children}</main>
      <TabBar onNotices={openNotices} />
      <Modal
        open={notices}
        onClose={() => setNotices(false)}
        title="All Notifications"
        className="h-[min(640px,90dvh)] max-w-2xl"
      >
        <NotificationList onOpen={() => setNotices(false)} />
      </Modal>
    </div>
  );
}
