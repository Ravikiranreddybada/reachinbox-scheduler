'use client';
import { Eye, EyeOff } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { API, request } from '@/lib/api';
import { cn } from '@/lib/cn';
import { EMAIL_RE } from '@/lib/format';
import { redirectError } from '@/lib/redirectErrors';
import { usePasswordReset } from '@/lib/usePasswordReset';
import { GoogleMark } from './GoogleMark';
import { Logo, LogoTile } from './Logo';
import { Button, Input } from './ui/primitives';

const SLIDES = [
  {
    title: 'Follow-ups that stop by themselves',
    text: 'When a person replies, the next steps for that person are cancelled at once.',
  },
  {
    title: 'One inbox for every reply',
    text: 'Read and answer replies from all your mailboxes on one screen.',
  },
  {
    title: 'Limits that protect your mailbox',
    text: 'Set hourly and daily limits. Emails over a limit wait for the next free slot.',
  },
  {
    title: 'A restart loses nothing',
    text: 'The queue continues after a restart, and no email is sent two times.',
  },
];
const FACTS = [
  { value: 'Free', label: 'For everyone' },
  { value: '0', label: 'Plans or credits' },
  { value: '1', label: 'Inbox for replies' },
];
const SLIDE_MS = 4500;
export const MIN_PASSWORD = 8;

function Showcase() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setIndex((value) => (value + 1) % SLIDES.length), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [index]);
  const slide = SLIDES[index]!;
  return (
    <section
      aria-label="What you get"
      className="relative m-2.5 hidden w-[43%] flex-col items-center overflow-hidden rounded-2xl bg-[#01030f] px-10 py-20 text-white lg:flex"
    >
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(90%_55%_at_60%_-5%,#2340b8_0%,#101a63_45%,transparent_100%)]"
      />
      <motion.div
        aria-hidden
        className="absolute -top-24 left-1/2 h-96 w-28 rotate-[24deg] bg-white/10 blur-3xl"
        animate={{ x: [-140, 160, -140], opacity: [0.4, 0.9, 0.4] }}
        transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
      />
      <h2 className="relative max-w-sm text-center text-[32px] leading-[1.15] font-semibold tracking-tight">
        Email outreach that respects the reader
      </h2>
      <div className="relative mt-12 flex w-full max-w-md items-center gap-5">
        <div className="flex flex-col items-center gap-2">
          {SLIDES.map((item, position) => (
            <button
              key={item.title}
              type="button"
              aria-label={`Show: ${item.title}`}
              aria-current={position === index}
              onClick={() => setIndex(position)}
              className={cn(
                'w-1.5 rounded-full transition-all duration-500',
                position === index ? 'h-7 bg-white' : 'h-1.5 bg-white/45',
              )}
            />
          ))}
        </div>
        <div className="relative h-48 flex-1">
          <div className="absolute inset-x-4 -top-3 h-20 rounded-2xl bg-white/5" />
          <AnimatePresence mode="popLayout">
            <motion.div
              key={slide.title}
              initial={{ opacity: 0, y: 28, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -24, scale: 0.97 }}
              transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 flex flex-col justify-center rounded-2xl border border-white/5 bg-gradient-to-b from-[#3a4378] to-[#20253f] p-6"
            >
              <p className="text-lg font-semibold">{slide.title}</p>
              <p className="mt-2 leading-relaxed text-white/80">{slide.text}</p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <dl className="relative mt-auto flex divide-x divide-white/25">
        {FACTS.map((fact) => (
          <div key={fact.label} className="flex flex-col-reverse px-8 text-center">
            <dt className="mt-1 text-sm text-white/80">{fact.label}</dt>
            <dd className="text-[28px] font-bold tracking-tight">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The frame of all pages before sign-in. */
export function AuthFrame({
  onSubmit,
  children,
}: {
  onSubmit: (event: FormEvent) => void;
  children: ReactNode;
}) {
  return (
    <div className="dark flex min-h-dvh bg-black text-[#e0e0e2]">
      <Showcase />
      <main className="relative flex flex-1 flex-col items-center px-6 py-10">
        <div
          aria-hidden
          className="absolute inset-0 bg-[linear-gradient(#ffffff0d_1px,transparent_1px),linear-gradient(90deg,#ffffff0d_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(80%_70%_at_70%_0%,#000,transparent)]"
        />
        <div className="relative flex items-center gap-2.5">
          <LogoTile className="size-8" />
          <Logo className="h-5" />
        </div>
        <motion.form
          noValidate
          onSubmit={onSubmit}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className="relative my-auto w-full max-w-xs space-y-4"
        >
          {children}
        </motion.form>
      </main>
    </div>
  );
}

/** A token from an email link. It is after "#", so no server log sees it. */
const useHashValue = (name: string) =>
  useSyncExternalStore(
    () => () => undefined,
    () => new URLSearchParams(window.location.hash.slice(1)).get(name) ?? '',
    () => '',
  );

/** Joins the workspace of an invite link. The person is signed in, so a refusal is only shown. */
async function acceptInvite(token: string): Promise<void> {
  try {
    await request('/api/workspaces/invites/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : 'Could not accept the invite.');
  }
}

export function AuthScreen({ mode }: { mode: 'signin' | 'signup' }) {
  const signup = mode === 'signup';
  const router = useRouter();
  const params = useSearchParams();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(redirectError(params.get('auth_error')));
  const [busy, setBusy] = useState(false);
  const canReset = usePasswordReset();
  const [checkMail, setCheckMail] = useState(false);
  const verify = useHashValue('verify');
  const invite = useHashValue('invite');

  // Already signed in? Skip the form.
  useEffect(() => {
    request('/auth/me')
      .then(async () => {
        const token = new URLSearchParams(window.location.hash.slice(1)).get('invite');
        if (token) await acceptInvite(token);
        router.replace('/home');
      })
      .catch(() => undefined);
  }, [router]);

  const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((value) => ({ ...value, [key]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const email = form.email.trim();
    if (signup && !form.name.trim()) return setError('Enter your name.');
    if (!EMAIL_RE.test(email)) return setError('Enter a valid email address.');
    if (form.password.length < MIN_PASSWORD) {
      return setError(`Password must be at least ${MIN_PASSWORD} characters.`);
    }
    setError('');
    setBusy(true);
    try {
      const answer = (await request(signup ? '/auth/signup' : '/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password: form.password,
          ...(signup ? { name: form.name.trim() } : verify ? { confirm: verify } : {}),
        }),
      })) as { verify?: boolean };
      if (answer.verify) return setCheckMail(true);
      if (invite) await acceptInvite(invite);
      router.replace('/home');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign in.');
      setBusy(false);
    }
  }

  return (
    <AuthFrame onSubmit={submit}>
      <h1 className="text-center text-[28px] font-bold tracking-tight">
        {signup ? 'Create New Account' : 'Welcome Back'}
      </h1>
      <a
        href={`${API}/auth/google`}
        className="flex h-11 items-center justify-center gap-2 rounded-lg bg-[#262626] font-semibold transition-colors hover:bg-[#404040]"
      >
        <GoogleMark /> {signup ? 'Sign Up' : 'Log In'} with Google
      </a>
      <div className="flex items-center gap-3 py-2">
        <span className="h-px flex-1 bg-[#262626]" /> or
        <span className="h-px flex-1 bg-[#262626]" />
      </div>
      {(checkMail || (verify && !signup)) && (
        <p role="status" className="text-center text-sm text-neutral-600">
          {checkMail
            ? `Check ${form.email.trim()} for a link. Open it, then log in there.`
            : 'Log in with your password to confirm your email.'}
        </p>
      )}
      {invite && !checkMail && (
        <p role="status" className="text-center text-sm text-neutral-600">
          You are invited to a workspace. Use the address that got the invite.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-error-100 px-3 py-2 text-sm text-error-700">
          {error}
        </p>
      )}
      {signup && (
        <Input
          aria-label="Full Name"
          placeholder="Full Name"
          autoComplete="name"
          value={form.name}
          onChange={set('name')}
        />
      )}
      <Input
        aria-label="Email"
        type="email"
        placeholder="Email"
        autoComplete="email"
        value={form.email}
        onChange={set('email')}
      />
      <div className="relative">
        <Input
          aria-label="Password"
          type={visible ? 'text' : 'password'}
          placeholder="Password"
          autoComplete={signup ? 'new-password' : 'current-password'}
          value={form.password}
          onChange={set('password')}
          className="pr-11"
        />
        <button
          type="button"
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible((value) => !value)}
          className="absolute top-1/2 right-3 -translate-y-1/2 text-neutral-500 hover:text-ink"
        >
          {visible ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
      </div>
      {!signup && canReset && (
        <Link
          href="/forgot-password"
          className="block text-right text-sm text-neutral-600 hover:text-ink"
        >
          Forgot your password?
        </Link>
      )}
      <Button type="submit" size="lg" busy={busy} className="mt-2 w-full">
        {signup ? 'Sign Up' : 'Log In'}
      </Button>
      <p className="text-center text-sm text-neutral-600">
        {signup ? 'Already have an account?' : "Don't have an account?"}{' '}
        <Link
          href={`${signup ? '/signin' : '/signup'}${invite ? `#invite=${invite}` : ''}`}
          className="font-bold text-ink"
        >
          {signup ? 'Log In' : 'Sign Up'}
        </Link>
      </p>
    </AuthFrame>
  );
}
