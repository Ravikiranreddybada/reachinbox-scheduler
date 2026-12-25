'use client';
import {
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Hourglass,
  Pause,
  Send,
  Server,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { fullDateTime } from '@/lib/format';
import type { EmailEvent } from '@/lib/types';

const time = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const NEUTRAL = 'text-neutral-700';

/** One event in plain words, with an icon and a tone. */
function describe(
  event: EmailEvent,
  test?: boolean,
): { icon: ReactNode; text: string; tone: string } {
  const { details } = event;
  if (event.kind === 'status') {
    switch (event.status) {
      case 'SCHEDULED':
        if (!event.fromStatus) {
          return {
            icon: <Clock size={14} />,
            text: details.scheduledAt
              ? `Queued to send at ${fullDateTime(details.scheduledAt)}.`
              : 'Queued.',
            tone: NEUTRAL,
          };
        }
        if (event.fromStatus === 'FAILED') {
          return { icon: <Clock size={14} />, text: 'Queued again after a retry.', tone: NEUTRAL };
        }
        return {
          icon: <Clock size={14} />,
          text: 'The attempt did not go through. SupMail will try again.',
          tone: 'text-warning-700',
        };
      case 'PROCESSING':
        return {
          icon: <Send size={14} />,
          text:
            details.attempts && details.attempts > 1
              ? `Picked up for sending (attempt ${details.attempts}).`
              : 'Picked up for sending.',
          tone: NEUTRAL,
        };
      case 'SENT':
        return test
          ? {
              icon: <CircleCheck size={14} />,
              text: 'Sent (test): the test server took it, and it reached nobody.',
              tone: 'text-warning-700',
            }
          : { icon: <CircleCheck size={14} />, text: 'Sent.', tone: 'text-success-600' };
      case 'CANCELLED':
        return { icon: <CircleX size={14} />, text: event.message || 'Cancelled.', tone: NEUTRAL };
      case 'FAILED':
        return {
          icon: <CircleAlert size={14} />,
          text: event.message ? `Failed: ${event.message}` : 'Failed.',
          tone: 'text-error-700',
        };
      default:
        return { icon: <Clock size={14} />, text: String(event.status), tone: NEUTRAL };
    }
  }
  if (event.kind === 'server_reply') {
    const failed = details.willRetry !== undefined;
    const code = details.code ? ` ${details.code}` : '';
    return {
      icon: <Server size={14} />,
      text: event.message
        ? `Mail server answered${code}: ${event.message}`
        : 'The mail server accepted the email.',
      tone: failed ? 'text-error-700' : NEUTRAL,
    };
  }
  const until = details.until ? ` Next check ${fullDateTime(details.until)}.` : '';
  return {
    icon: event.kind === 'held' ? <Pause size={14} /> : <Hourglass size={14} />,
    text: `${event.message ?? ''}${until}`,
    tone: NEUTRAL,
  };
}

/**
 * The email's history: when it was queued, why it waited, what the mail
 * server said. Status changes come from a database trigger, decisions from
 * the worker, so nothing here is guessed.
 */
export function Timeline({ events, test }: { events: EmailEvent[]; test?: boolean }) {
  return (
    <section
      aria-labelledby="timeline-title"
      className="mt-8 rounded-2xl border border-line/60 p-5"
    >
      <h2 id="timeline-title" className="mb-3 text-base font-semibold">
        Timeline
      </h2>
      {events.length === 0 ? (
        <p className="text-sm text-neutral-600">
          No timeline for this email. It was created before SupMail started recording one.
        </p>
      ) : (
        <ol className="space-y-3">
          {events.map((event) => {
            const { icon, text, tone } = describe(event, test);
            return (
              <li key={event.id} className="flex gap-3 text-sm">
                <span className={`mt-0.5 shrink-0 ${tone}`} aria-hidden>
                  {icon}
                </span>
                <div className="min-w-0">
                  <p className={`break-words ${tone}`}>{text}</p>
                  <time dateTime={event.at} className="text-xs text-neutral-600">
                    {time(event.at)}
                    {event.count > 1 && ` · seen ${event.count} times, last ${time(event.lastAt)}`}
                  </time>
                  {event.explanation && (
                    <p className="mt-1 rounded-lg bg-panel px-3 py-2 text-xs text-neutral-700">
                      <b className="font-semibold">{event.explanation.summary}</b>{' '}
                      {event.explanation.nextStep}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
