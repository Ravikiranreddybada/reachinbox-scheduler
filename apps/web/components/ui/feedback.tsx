'use client';
import type { UseQueryResult } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, CircleCheck } from 'lucide-react';
import { motion } from 'motion/react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { Button, IconButton } from './primitives';

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={cn('skeleton animate-shimmer rounded-lg', className)} aria-hidden />
);

export const SkeletonRows = ({ rows = 5 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="space-y-3 py-4">
    {Array.from({ length: rows }, (_, index) => (
      <Skeleton key={index} className="h-12 w-full" />
    ))}
  </div>
);

export function ErrorState({ error, retry }: { error: Error; retry: () => void }) {
  // A second try cannot bring back something that does not exist.
  const missing = error instanceof ApiError && error.status === 404;
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-20 text-center">
      <strong className="text-lg">{missing ? 'Not found' : 'This did not load'}</strong>
      <p className="text-neutral-600">
        {missing ? 'It was deleted, or the link is wrong.' : error.message}
      </p>
      {missing ? (
        <Link href="/home" className="font-semibold text-primary-600 underline">
          Go to Home
        </Link>
      ) : (
        <Button variant="soft" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Shows the loading, error, or data state of one query. */
export function Load<T>({
  query,
  skeleton,
  children,
}: {
  query: UseQueryResult<T>;
  skeleton?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  return <>{skeleton ?? <SkeletonRows />}</>;
}

/** The two-column first-use screen: picture on the left, reasons on the right. */
export function Intro({
  art,
  title,
  text,
  action,
  pill,
  benefits,
}: {
  art: ReactNode;
  title: string;
  text: string;
  action: ReactNode;
  pill?: string;
  benefits: string[];
}) {
  return (
    <div className="mx-auto grid max-w-5xl items-center gap-10 px-2 py-10 lg:min-h-[70dvh] lg:grid-cols-2 lg:gap-14">
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
      >
        {art}
      </motion.div>
      <motion.div
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.7, delay: 0.1, ease: [0.22, 1, 0.36, 1] }}
      >
        <h2 className="text-[28px] leading-tight font-semibold tracking-[-.56px]">{title}</h2>
        <p className="mt-2 mb-4 text-neutral-600">{text}</p>
        {action}
        {pill && (
          <p className="mt-4 w-fit rounded-full bg-primary-50 px-3 py-1 text-sm text-primary-700">
            {pill}
          </p>
        )}
        <p className="mt-5 mb-2 text-xs font-bold text-neutral-600">Benefits</p>
        <ul className="space-y-2.5">
          {benefits.map((benefit) => (
            <li key={benefit} className="flex items-center gap-2 text-neutral-700">
              <CircleCheck size={15} className="shrink-0 text-neutral-500" aria-hidden /> {benefit}
            </li>
          ))}
        </ul>
      </motion.div>
    </div>
  );
}

export const Empty = ({
  title,
  text,
  children,
}: {
  title: string;
  text?: string;
  children?: ReactNode;
}) => (
  <motion.div
    initial={{ opacity: 0, y: 10 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.4 }}
    className="flex flex-col items-center px-4 py-20 text-center"
  >
    <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
    {text && <p className="mt-2 mb-5 max-w-sm text-neutral-600">{text}</p>}
    {children}
  </motion.div>
);

export function Pager({
  page,
  limit,
  total,
  onPage,
}: {
  page: number;
  limit: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= limit) return null;
  const last = Math.ceil(total / limit);
  return (
    <div className="flex items-center justify-end gap-2 py-3 text-sm text-neutral-600">
      {(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total.toLocaleString()}
      <IconButton label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        <ChevronLeft size={16} />
      </IconButton>
      <IconButton label="Next page" disabled={page >= last} onClick={() => onPage(page + 1)}>
        <ChevronRight size={16} />
      </IconButton>
    </div>
  );
}
