'use client';
import { ArrowRight, ChevronLeft, ChevronRight, Reply, User } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
import type { IconType } from 'react-icons';
import { MdCheck, MdGroup, MdInbox, MdMail, MdRocketLaunch, MdSend } from 'react-icons/md';
import { useApp } from '@/components/AppProvider';
import { Bar, Tile, Wire } from '@/components/art';
import { Page } from '@/components/shell/Page';
import { IconButton, buttonClass, Card } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useApi } from '@/lib/query';

interface Progress {
  accounts: number;
  leads: number;
  campaigns: number;
  launched: number;
  replies: number;
}
interface Action {
  title: string;
  text: string;
  cta: string;
  href: string;
  strong?: boolean;
}
interface HomeStep {
  key: keyof Progress;
  title: string;
  Icon: IconType;
  heading: string;
  art: ReactNode;
  actions: Action[];
}

const Person = ({ name, role }: { name: string; role: string }) => (
  <span className="flex items-center gap-2">
    <span className="grid size-7 place-items-center rounded-full bg-[#1754cf] text-white">
      <User size={13} />
    </span>
    <span>
      <b className="block">{name}</b>
      <span className="text-neutral-600">{role}</span>
    </span>
  </span>
);

const STEPS: HomeStep[] = [
  {
    key: 'accounts',
    title: 'Setup Email Accounts',
    Icon: MdMail,
    heading: 'Choose your email setup',
    art: (
      <>
        <div className="space-y-5 font-semibold">
          {['maya@example.com', 'leo@example.org', 'team@example.net'].map((email) => (
            <p key={email}>@ {email}</p>
          ))}
        </div>
        <Wire />
        <Tile className="w-52 space-y-4">
          <b className="block">Email Accounts</b>
          {[28, 20, 24].map((width) => (
            <div key={width} className="flex items-center gap-2">
              <MdMail className="text-primary-600" />
              <span style={{ width: width * 4 }}>
                <Bar />
              </span>
              <span className="ml-auto size-2 rounded-full bg-success-500" />
            </div>
          ))}
        </Tile>
      </>
    ),
    actions: [
      {
        title: 'Connect Your Own Accounts',
        text: 'Add any mailbox with SMTP and IMAP, and manage everything here.',
        cta: 'Connect Accounts',
        href: '/email-accounts',
      },
      {
        title: 'Send One Email Now',
        text: 'No campaign needed. Write one email and schedule it for a list.',
        cta: 'Open Quick Send',
        href: '/compose',
        strong: true,
      },
    ],
  },
  {
    key: 'leads',
    title: 'Build Your Lead List',
    Icon: MdGroup,
    heading: 'Bring your own leads',
    art: (
      <>
        <Tile className="w-44 space-y-3">
          <b className="block">Lead List</b>
          <Bar className="w-3/4" />
          <p className="rounded-md border border-primary-500 bg-primary-50 px-2 py-1 font-semibold">
            Maya Lindqvist
          </p>
          <Bar className="w-2/3" />
        </Tile>
        <Wire />
        <Tile>
          <Person name="Maya Lindqvist" role="Head of Sales" />
          <p className="mt-2 font-semibold">example.com · Stockholm</p>
        </Tile>
      </>
    ),
    actions: [
      {
        title: 'Website Visitor',
        text: 'See which leads open your website after they click your email.',
        cta: 'Find Visitors',
        href: '/website-visitor',
      },
      {
        title: 'Import and Find Leads',
        text: 'Import a CSV file, then search your leads with filters.',
        cta: 'Find Leads',
        href: '/lead-finder',
        strong: true,
      },
    ],
  },
  {
    key: 'campaigns',
    title: 'Create Your Campaign',
    Icon: MdSend,
    heading: 'Create a personal sequence',
    art: (
      <>
        <Tile>
          <Person name="Maya Lindqvist" role="Head of Sales" />
        </Tile>
        <Wire />
        <Tile className="w-60 space-y-2">
          <p>
            <span className="text-neutral-600">Subject</span> <b>Question for Maya</b>
          </p>
          <hr className="border-line/60" />
          <p>
            Hi <mark className="rounded bg-secondary-200 px-1 text-secondary-800">Maya</mark>, I saw
            the news about{' '}
            <mark className="rounded bg-secondary-200 px-1 text-secondary-800">Example AB</mark>.
          </p>
          <Bar className="w-full" />
          <Bar className="w-1/2" />
        </Tile>
      </>
    ),
    actions: [
      {
        title: 'Create a Sequence',
        text: 'Write the first email and the follow-ups. Variables fill in each name.',
        cta: 'Create Campaign',
        href: '/campaigns',
        strong: true,
      },
    ],
  },
  {
    key: 'launched',
    title: 'Launch With Confidence',
    Icon: MdRocketLaunch,
    heading: 'Check, then launch',
    art: (
      <Tile className="w-64 space-y-3 text-sm">
        {['Accounts connected', 'Send window set', 'Limits on', 'Unsubscribe link on'].map(
          (item) => (
            <p key={item} className="flex items-center gap-2">
              <span className="grid size-5 place-items-center rounded-full bg-success-300 text-white">
                <MdCheck />
              </span>
              {item}
            </p>
          ),
        )}
      </Tile>
    ),
    actions: [
      {
        title: 'Test Inbox Placement',
        text: 'Send a test to your own mailboxes. See if it lands in the inbox or in spam.',
        cta: 'Run a Test',
        href: '/inbox-placement',
      },
      {
        title: 'Launch a Campaign',
        text: 'The last step of the builder shows a summary before anything is sent.',
        cta: 'Open Campaigns',
        href: '/campaigns',
        strong: true,
      },
    ],
  },
  {
    key: 'replies',
    title: 'Manage Replies With Onebox',
    Icon: MdInbox,
    heading: 'All replies in one place',
    art: (
      <>
        <Tile className="w-52 space-y-3">
          <b className="block">Onebox</b>
          <p className="flex items-center gap-2 rounded-md bg-primary-50 p-2 font-semibold">
            <Reply size={13} /> Yes, let us talk
          </p>
          <Bar className="w-3/4" />
          <Bar className="w-1/2" />
        </Tile>
        <Wire />
        <Tile className="font-semibold text-success-600">Interested</Tile>
      </>
    ),
    actions: [
      {
        title: 'Read and Reply',
        text: 'Replies from all accounts come here, with simple tags and reminders.',
        cta: 'Open Onebox',
        href: '/onebox',
        strong: true,
      },
    ],
  },
];

const BANNERS = [
  {
    title: 'Let AI agents make your campaign',
    points: ['Reads your website', 'Chooses leads', 'Writes every email'],
    cta: 'Open AI Assistant',
    href: '/ai',
    tone: 'from-[#0f766e] to-[#1f4fc4]',
  },
  {
    title: 'Everything is free',
    points: ['No plans', 'No credits', 'No locked features'],
    cta: 'See analytics',
    href: '/analytics',
    tone: 'from-[#7b55d9] to-[#1f4fc4]',
  },
  {
    title: 'Send your first email in a minute',
    points: ['Upload a CSV', 'Choose a time', 'Set a limit'],
    cta: 'Compose email',
    href: '/compose',
    tone: 'from-[#5a86e8] to-[#1d44ab]',
  },
];
const BANNER_MS = 7000;

function Banners() {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setIndex((value) => (value + 1) % BANNERS.length), BANNER_MS);
    return () => clearTimeout(timer);
  }, [index]);
  const banner = BANNERS[index]!;
  const move = (step: number) =>
    setIndex((value) => (value + step + BANNERS.length) % BANNERS.length);
  return (
    <section aria-label="News">
      <div className="relative h-36 overflow-hidden rounded-2xl sm:h-28">
        <AnimatePresence initial={false}>
          <motion.div
            key={banner.title}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              'absolute inset-0 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r p-6 text-white',
              banner.tone,
            )}
          >
            <div>
              <p className="text-xl font-semibold sm:text-2xl">{banner.title}</p>
              <p className="mt-2 flex flex-wrap gap-x-4 text-sm">
                {banner.points.map((point) => (
                  <span key={point} className="flex items-center gap-1">
                    <MdCheck aria-hidden /> {point}
                  </span>
                ))}
              </p>
            </div>
            <Link
              href={banner.href}
              className="flex h-9 items-center gap-2 rounded-lg bg-[#141414] px-5 text-sm font-semibold"
            >
              {banner.cta} <ArrowRight size={14} />
            </Link>
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="mt-3 flex items-center gap-1.5">
        {BANNERS.map((item, position) => (
          <span
            key={item.title}
            className={cn(
              'h-2 rounded-full transition-all duration-300',
              position === index ? 'w-7 bg-neutral-500' : 'w-2 bg-neutral-300',
            )}
          />
        ))}
        <div className="ml-auto flex gap-2">
          <IconButton label="Previous banner" className="bg-panel" onClick={() => move(-1)}>
            <ChevronLeft size={15} />
          </IconButton>
          <IconButton label="Next banner" className="bg-panel" onClick={() => move(1)}>
            <ChevronRight size={15} />
          </IconButton>
        </div>
      </div>
    </section>
  );
}

function StepPanel({ step }: { step: HomeStep }) {
  return (
    <motion.div
      key={step.key}
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="overflow-hidden rounded-2xl border border-line/70 bg-panel"
    >
      <div
        aria-hidden
        className="flex min-h-52 items-center justify-center gap-1 overflow-hidden border-b border-line/70 p-5 text-xs"
      >
        {step.art}
      </div>
      <div className="p-5">
        <h3 className="mb-3 text-lg font-semibold">{step.heading}</h3>
        <div className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
          {step.actions.map((action) => (
            <div
              key={action.title}
              className={cn('rounded-xl p-4', action.strong ? 'bg-primary-100' : 'bg-neutral-50')}
            >
              <h4 className="text-base font-semibold">{action.title}</h4>
              <p className="mt-1 mb-3 min-h-10 text-neutral-600">{action.text}</p>
              <Link
                href={action.href}
                className={buttonClass({ variant: action.strong ? 'invert' : 'soft' }, 'w-full')}
              >
                {action.cta} <ArrowRight size={14} />
              </Link>
            </div>
          ))}
        </div>
      </div>
    </motion.div>
  );
}

export default function HomePage() {
  const { user } = useApp();
  const { data } = useApi<Progress>('/home');
  const [chosen, setChosen] = useState<number | null>(null);
  const done = STEPS.map((step) => Boolean(data?.[step.key]));
  const count = done.filter(Boolean).length;
  const percent = (count / STEPS.length) * 100;
  // Until the user picks one, show the first step that is not complete.
  const index = chosen ?? Math.max(done.indexOf(false), 0);

  return (
    <Page title={`Hey ${user.name.split(' ')[0]}!`}>
      <Card className="mx-auto max-w-[1000px] space-y-5 bg-canvas p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-medium">Get Started with SupMail</h2>
            <p className="text-neutral-600">
              Step {count} of {STEPS.length} complete
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div
              role="progressbar"
              aria-label="Setup"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-1.5 w-32 overflow-hidden rounded-full bg-neutral-300"
            >
              <motion.div
                className="h-full rounded-full bg-[#2a6bef]"
                animate={{ width: `${percent}%` }}
                transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
            {percent}%
          </div>
        </div>
        <Banners />
        <div className="grid gap-6 md:grid-cols-[250px_1fr]">
          <ol className="flex flex-col justify-between gap-1">
            {STEPS.map((step, position) => (
              <li key={step.key} className="relative flex-1 last:flex-none">
                {position < STEPS.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      'absolute top-8 bottom-1 left-[12px] hidden w-0.5 transition-colors duration-500 md:block',
                      done[position] || position === index ? 'bg-primary-200' : 'bg-neutral-200',
                    )}
                  />
                )}
                <button
                  type="button"
                  aria-current={position === index ? 'step' : undefined}
                  onClick={() => setChosen(position)}
                  className={cn(
                    'flex items-center gap-2 py-0.5 text-left text-base font-semibold transition-colors',
                    position === index ? 'text-primary-600' : 'hover:text-primary-700',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-6 shrink-0 place-items-center rounded-full text-[13px] transition-colors',
                      done[position]
                        ? 'bg-success-200 text-success-800'
                        : position === index
                          ? 'bg-primary-200 text-primary-700'
                          : 'bg-neutral-200 text-neutral-600',
                    )}
                  >
                    {done[position] ? <MdCheck /> : <step.Icon />}
                  </span>
                  {step.title}
                  {done[position] && <span className="sr-only">(complete)</span>}
                </button>
              </li>
            ))}
          </ol>
          <StepPanel step={STEPS[index]!} />
        </div>
      </Card>
    </Page>
  );
}
