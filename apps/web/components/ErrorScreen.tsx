'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { Button, buttonClass } from '@/components/ui/primitives';

/** What a person sees when a page crashes, in place of the framework's default screen. */
export function ErrorScreen({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <div
      role="alert"
      className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-4 text-center"
    >
      <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="max-w-sm text-neutral-600">
        This page stopped working. Try again. If it keeps happening, reload the page.
      </p>
      <div className="flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <Link href="/home" className={buttonClass({ variant: 'soft' })}>
          Go to Home
        </Link>
      </div>
    </div>
  );
}
