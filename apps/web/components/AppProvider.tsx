'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { toast as notify } from 'sonner';
import { API, ApiError, request } from '@/lib/api';
import type { Stats, User } from '@/lib/types';
import { LogoTile } from './Logo';
import { ErrorState } from './ui/feedback';

type ToastAction = { label: string; run: () => void };
type Ctx = {
  user: User;
  stats: Stats;
  /** Bumps when the server pushes a change; the quick-send lists re-fetch on it. */
  tick: number;
  refresh: () => void;
  reloadUser: () => Promise<void>;
  toast: (message: string, kind?: 'info' | 'error', action?: ToastAction) => void;
  signOut: () => Promise<void>;
};
const AppContext = createContext<Ctx | null>(null);
export const useApp = () => {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
};

const emptyStats: Stats = { scheduled: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 };
const REFRESH_GAP_MS = 1000;

const toast: Ctx['toast'] = (message, kind = 'info', action) => {
  const options = action ? { action: { label: action.label, onClick: action.run } } : undefined;
  if (kind === 'error') notify.error(message, options);
  else notify(message, options);
};

/** Loads the session once, guards every signed-in page, and owns live updates. */
export function AppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const client = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [stats, setStats] = useState<Stats>(emptyStats);
  const [tick, setTick] = useState(0);
  const [fatal, setFatal] = useState<Error | null>(null);

  const loadStats = useCallback(async () => {
    try {
      setStats(await request('/api/emails/stats'));
    } catch {
      /* counts are decoration; the list shows real errors */
    }
  }, []);
  const reloadUser = useCallback(async () => {
    const { user } = await request('/auth/me');
    setUser(user);
  }, []);

  useEffect(() => {
    reloadUser()
      .then(loadStats)
      .catch((error) => {
        if (error instanceof ApiError && error.status === 401) router.replace('/signin');
        else setFatal(error instanceof Error ? error : new Error('Could not reach the server.'));
      });
  }, [router, loadStats, reloadUser]);

  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn) return;
    // The API pushes changes; coalesce so a burst causes one refresh per second.
    const source = new EventSource(`${API}/api/events`, { withCredentials: true });
    let timer: ReturnType<typeof setTimeout> | null = null;
    source.onmessage = () => {
      timer ??= setTimeout(() => {
        timer = null;
        setTick((value) => value + 1);
        void loadStats();
        void client.invalidateQueries();
      }, REFRESH_GAP_MS);
    };
    return () => {
      source.close();
      if (timer) clearTimeout(timer);
    };
  }, [signedIn, loadStats, client]);

  const refresh = useCallback(() => {
    setTick((value) => value + 1);
    void loadStats();
    void client.invalidateQueries();
  }, [loadStats, client]);

  const signOut = useCallback(async () => {
    try {
      await request('/auth/logout', { method: 'POST' });
      client.clear();
      router.replace('/signin');
    } catch {
      toast('Could not log out. Try again.', 'error');
    }
  }, [router, client]);

  const value = useMemo(
    () => (user ? { user, stats, tick, refresh, reloadUser, toast, signOut } : null),
    [user, stats, tick, refresh, reloadUser, signOut],
  );

  if (fatal) return <ErrorState error={fatal} retry={() => location.reload()} />;
  if (!value) {
    return (
      <div role="status" aria-label="Loading" className="grid min-h-dvh place-items-center">
        <LogoTile className="size-12 animate-pulse" />
      </div>
    );
  }
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
