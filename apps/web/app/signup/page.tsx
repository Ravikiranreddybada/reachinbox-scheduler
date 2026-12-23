import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthScreen } from '@/components/AuthScreen';

export const metadata: Metadata = { title: 'Sign up' };

export default function SignUpPage() {
  return (
    <Suspense>
      <AuthScreen mode="signup" />
    </Suspense>
  );
}
