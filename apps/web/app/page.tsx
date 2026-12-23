'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/** Entry point: OAuth callbacks land here with a message, then we route onward. */
export default function Entry() {
  const router = useRouter();
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const authError = params.get('auth_error');
    if (authError) router.replace(`/signin?auth_error=${encodeURIComponent(authError)}`);
    else if (params.has('slack') || params.has('slack_error')) {
      router.replace(`/settings/integration?${params}`);
    } else router.replace('/home');
  }, [router]);
  return <div className="min-h-dvh" aria-busy="true" />;
}
