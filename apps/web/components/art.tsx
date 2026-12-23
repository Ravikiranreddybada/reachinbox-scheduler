import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** Small parts for the drawn scenes on the home and first-use screens. All people are made up. */
export const Bar = ({ className }: { className?: string }) => (
  <span className={cn('block h-2 rounded-full bg-neutral-300', className)} />
);

export const Wire = ({ className }: { className?: string }) => (
  <span
    aria-hidden
    className={cn(
      'h-0.5 min-w-6 flex-1 animate-dash bg-[linear-gradient(90deg,var(--neutral-600)_50%,transparent_0)] bg-[size:12px_2px]',
      className,
    )}
  />
);

export const Tile = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('rounded-xl bg-neutral-50 p-3 text-xs shadow-card', className)}>
    {children}
  </div>
);

/** The colour frame around a first-use picture. */
export const Frame = ({ children }: { children: ReactNode }) => (
  <div className="rounded-2xl bg-gradient-to-br from-[#4a6bf0] via-[#6a55d8] to-[#b46bb8] p-3">
    <div className="grid aspect-[16/9.5] place-items-center overflow-hidden rounded-lg bg-card p-5">
      {children}
    </div>
  </div>
);
