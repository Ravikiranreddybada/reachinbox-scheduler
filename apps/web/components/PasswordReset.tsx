'use client';
import Link from 'next/link';
import { type FormEvent, useState, useSyncExternalStore } from 'react';
import { request } from '@/lib/api';
import { EMAIL_RE } from '@/lib/format';
import { usePasswordReset } from '@/lib/usePasswordReset';
import { AuthFrame, MIN_PASSWORD } from './AuthScreen';
import { Button, Input } from './ui/primitives';

const Title = ({ children }: { children: string }) => (
  <h1 className="text-center text-[28px] font-bold tracking-tight">{children}</h1>
);
const Problem = ({ text }: { text: string }) =>
  text ? (
    <p role="alert" className="rounded-lg bg-error-100 px-3 py-2 text-sm text-error-700">
      {text}
    </p>
  ) : null;
const Done = ({ children }: { children: string }) => (
  <p role="status" className="text-center text-sm text-neutral-600">
    {children}
  </p>
);
const Back = () => (
  <p className="text-center text-sm">
    <Link href="/signin" className="font-bold text-ink">
      Back to Log In
    </Link>
  </p>
);

function useSubmit(path: string) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const run = async (body: object) => {
    setError('');
    setBusy(true);
    try {
      await request(path, { method: 'POST', body: JSON.stringify(body) });
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Try again.');
    }
    setBusy(false);
  };
  return { error, setError, busy, done, run };
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const { error, setError, busy, done, run } = useSubmit('/auth/forgot');
  const available = usePasswordReset();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!EMAIL_RE.test(email.trim())) return setError('Enter a valid email address.');
    void run({ email: email.trim() });
  };
  return (
    <AuthFrame onSubmit={submit}>
      <Title>Reset Password</Title>
      {available === false ? (
        <Done>This server cannot send account email yet. Use Log In with Google instead.</Done>
      ) : done ? (
        <Done>
          {`If an account exists for ${email.trim()}, a link is on its way. It works for one hour.`}
        </Done>
      ) : (
        <>
          <Problem text={error} />
          <Input
            aria-label="Email"
            type="email"
            placeholder="Email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Button type="submit" size="lg" busy={busy} className="w-full">
            Send Link
          </Button>
        </>
      )}
      <Back />
    </AuthFrame>
  );
}

const watchHash = (update: () => void) => {
  window.addEventListener('hashchange', update);
  return () => window.removeEventListener('hashchange', update);
};

export function ResetPassword() {
  // The token is after "#", so the browser does not send it with the page request.
  const token = useSyncExternalStore(
    watchHash,
    () => window.location.hash.slice(1),
    () => '',
  );
  const [password, setPassword] = useState('');
  const { error, setError, busy, done, run } = useSubmit('/auth/reset');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!token) return setError('This link is not complete. Open it from the email again.');
    if (password.length < MIN_PASSWORD) {
      return setError(`Password must be at least ${MIN_PASSWORD} characters.`);
    }
    void run({ token, password });
  };
  return (
    <AuthFrame onSubmit={submit}>
      <Title>New Password</Title>
      {done ? (
        <Done>
          Your password is changed, all devices are signed out, and your API keys are deleted.
        </Done>
      ) : (
        <>
          <Problem text={error} />
          <Input
            aria-label="New password"
            type="password"
            placeholder="New password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <Button type="submit" size="lg" busy={busy} className="w-full">
            Save Password
          </Button>
        </>
      )}
      <Back />
    </AuthFrame>
  );
}
