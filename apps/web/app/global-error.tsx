'use client';
import { ErrorScreen } from '@/components/ErrorScreen';
import './globals.css';

/** Replaces the root layout when that is what crashed, so it brings its own page. */
export default function GlobalError(props: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <ErrorScreen {...props} />
      </body>
    </html>
  );
}
