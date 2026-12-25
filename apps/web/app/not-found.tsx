'use client';
import Link from 'next/link';
import { buttonClass } from '@/components/ui/primitives';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="max-w-sm text-neutral-600">This address does not match any page.</p>
      <Link href="/home" className={buttonClass()}>
        Go to Home
      </Link>
    </main>
  );
}
