'use client';
import { Eye, EyeOff } from 'lucide-react';
import { type ComponentProps, type FormEvent, useState } from 'react';
import { EMAIL_RE } from '@/lib/format';
import type { Sender } from '@/lib/models';
import { send, useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Field, Input } from '../ui/primitives';
import type { AccountInput, ServerInput } from './csv';

export type Provider = 'google' | 'outlook' | 'custom';
const HOSTS: Record<Provider, { smtp: string; imap: string }> = {
  google: { smtp: 'smtp.gmail.com', imap: 'imap.gmail.com' },
  outlook: { smtp: 'smtp.office365.com', imap: 'outlook.office365.com' },
  custom: { smtp: '', imap: '' },
};
const TIPS: Record<Provider, string[]> = {
  google: [
    'Turn on 2-Step Verification in your Google account.',
    'Google makes a 16-letter App Password for you at myaccount.google.com/apppasswords.',
    'Paste it below. Your normal Google password does not work here.',
    'School and work accounts often block this. Then use a personal Gmail.',
  ],
  outlook: [
    'Many Microsoft accounts do not allow password login for mail apps.',
    'Use an app password if your organization allows it.',
    'Without one, the server needs a Microsoft app registration to offer Microsoft sign-in.',
  ],
  custom: [
    'Turn on SMTP and IMAP in your mail provider settings.',
    'Use the login of that mailbox.',
  ],
};

function PasswordInput(props: ComponentProps<'input'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <Input {...props} type={shown ? 'text' : 'password'} autoComplete="off" className="pr-10" />
      <button
        type="button"
        aria-label={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown((value) => !value)}
        className="absolute top-1/2 right-3 -translate-y-1/2 text-neutral-500 hover:text-ink"
      >
        {shown ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  );
}

type ServerDraft = Record<'host' | 'port' | 'user' | 'password', string>;

function ServerFields({
  kind,
  value,
  onChange,
}: {
  kind: 'SMTP' | 'IMAP';
  value: ServerDraft;
  onChange: (value: ServerDraft) => void;
}) {
  const bind = (field: keyof ServerDraft) => ({
    value: value[field],
    onChange: (event: { target: { value: string } }) =>
      onChange({ ...value, [field]: event.target.value }),
  });
  return (
    <>
      <Field label={`${kind} Username`}>
        <Input placeholder="Empty: same as email" {...bind('user')} />
      </Field>
      <Field label={`${kind} Password`}>
        <PasswordInput placeholder="Password" {...bind('password')} />
      </Field>
      <Field label={`${kind} Host`}>
        <Input placeholder={`${kind.toLowerCase()}.example.com`} {...bind('host')} />
      </Field>
      <Field label={`${kind} Port`}>
        <Input type="number" min={1} max={65535} {...bind('port')} />
      </Field>
    </>
  );
}

/** Adds an account, or changes the servers of the given one. */
export function AccountForm({
  provider,
  sender,
  onClose,
}: {
  provider: Provider;
  sender?: Sender;
  onClose: () => void;
}) {
  const [email, setEmail] = useState(sender?.email ?? '');
  const [displayName, setDisplayName] = useState(sender?.displayName ?? '');
  const [smtp, setSmtp] = useState<ServerDraft>({
    host: sender?.smtpHost ?? HOSTS[provider].smtp,
    port: String(sender?.smtpPort ?? 587),
    user: sender?.smtpUser ?? '',
    password: '',
  });
  const [imap, setImap] = useState<ServerDraft>({
    host: sender?.imapHost ?? HOSTS[provider].imap,
    port: String(sender?.imapPort ?? 993),
    user: sender?.imapUser ?? '',
    password: '',
  });
  const [touched, setTouched] = useState(false);
  const validEmail = EMAIL_RE.test(email.trim());

  // Google shows an App Password in four groups. The spaces are not part of it.
  const appPassword = smtp.password.replace(/\s+/g, '');
  const wrongAppPassword =
    provider === 'google' && appPassword !== '' && !/^[a-z]{16}$/i.test(appPassword);

  /** A server counts only with a password, because the API checks each login before it saves. */
  const server = (draft: ServerDraft): ServerInput | undefined =>
    draft.host.trim() && draft.password
      ? {
          host: draft.host.trim(),
          port: Number(draft.port),
          user: draft.user.trim() || email.trim(),
          password: draft.password,
        }
      : undefined;
  const login = provider === 'google' ? { ...smtp, password: appPassword } : smtp;
  const save = useAction(
    () => {
      const body: AccountInput = {
        email: email.trim(),
        displayName: displayName.trim(),
        smtp: server(login),
        // Google and Microsoft use one password for both servers.
        imap: server(provider === 'custom' ? imap : { ...imap, password: login.password }),
      };
      const { email: _email, ...change } = body;
      return sender
        ? send('PATCH', `/senders/${sender.id}`, change)
        : send('POST', '/senders', body);
    },
    {
      success: sender
        ? 'Account saved.'
        : server(smtp)
          ? 'Account connected.'
          : 'Account added in test mode. It is not connected yet.',
      onSuccess: onClose,
    },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (validEmail && !wrongAppPassword) save.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={sender ? `Edit ${sender.email}` : 'Add New Sender Email'}
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="account-form" busy={save.isPending}>
            {save.isPending ? 'Checking login' : sender ? 'Save' : 'Connect'}
          </Button>
        </>
      }
    >
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-neutral-600">
        {TIPS[provider].map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ol>
      <form id="account-form" noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        <Field label="Sender Name">
          <Input
            maxLength={120}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </Field>
        <Field label="Email" error={touched && !validEmail ? 'Enter a valid email.' : undefined}>
          <Input
            type="email"
            placeholder="user@example.com"
            disabled={Boolean(sender)}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        {provider === 'custom' ? (
          <>
            <ServerFields kind="SMTP" value={smtp} onChange={setSmtp} />
            <ServerFields kind="IMAP" value={imap} onChange={setImap} />
          </>
        ) : (
          <Field
            label="App Password"
            className="sm:col-span-2"
            error={
              touched && wrongAppPassword
                ? 'This is not an App Password. It has 16 letters, and Google makes it for you.'
                : undefined
            }
          >
            <PasswordInput
              value={smtp.password}
              onChange={(event) => setSmtp((value) => ({ ...value, password: event.target.value }))}
            />
          </Field>
        )}
      </form>
      <p className="mt-4 text-xs text-neutral-600">
        SMTP sends, and IMAP reads replies. Without a password, this account sends through the
        shared test server and cannot read replies. Passwords are stored encrypted.
      </p>
    </Modal>
  );
}
