'use client';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { localZone } from '@/lib/dates';
import type { AiOverview, LeadList, List } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import type { AiState } from '../campaign/SequenceStep';
import { Button, Card, Field, Input, NativeSelect, Switch, Textarea } from '../ui/primitives';

const MIN_GOAL = 10;
const EMAIL_COUNTS = [1, 2, 3, 4, 5, 6, 7];
const START = {
  goal: '',
  website: '',
  listId: '',
  emails: 3,
  language: 'English',
  firstLines: true,
  replyDrafts: true,
};

/** One short form. The agents do the rest. */
export function AgentForm({ state }: { state: AiOverview }) {
  const [form, setForm] = useState(START);
  const lists = useApi<List<LeadList>>('/lead-lists').data?.items ?? [];
  const languages = useApi<AiState>('/ai').data?.languages ?? [START.language];
  const set = (change: Partial<typeof START>) => setForm((value) => ({ ...value, ...change }));
  const start = useAction(() =>
    send('POST', '/ai-runs', {
      ...form,
      goal: form.goal.trim(),
      website: form.website.trim(),
      listId: form.listId || null,
      timezone: localZone(),
    }),
  );
  return (
    <Card className="p-5 sm:p-6">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          start.mutate();
        }}
      >
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <Bot size={20} className="text-primary-600" aria-hidden /> Let AI agents make your
          campaign
        </h2>
        <p className="mt-1 mb-5 text-sm text-neutral-600">
          They read your website, choose leads, write the emails and check them. You get a draft.
          Nothing is sent until you launch it.
        </p>
        <Field
          label="What do you want?"
          hint="Say what you offer, to whom, and what they should do."
        >
          <Textarea
            value={form.goal}
            maxLength={2000}
            placeholder="For example: Book demos of our invoice tool with finance leads at small companies."
            onChange={(event) => set({ goal: event.target.value })}
          />
        </Field>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field
            label="Your website"
            hint={
              state.facts
                ? `Optional. SupMail knows ${state.facts} facts.`
                : 'Makes the emails true.'
            }
          >
            <Input
              value={form.website}
              maxLength={500}
              inputMode="url"
              placeholder="example.com"
              onChange={(event) => set({ website: event.target.value })}
            />
          </Field>
          <Field
            label="Choose leads from"
            hint={state.leads ? undefined : 'No leads yet. You can add them later.'}
          >
            <NativeSelect
              value={form.listId}
              onChange={(event) => set({ listId: event.target.value })}
            >
              <option value="">All leads ({state.leads.toLocaleString()})</option>
              {lists.map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name} ({list.leads.toLocaleString()})
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Emails">
            <NativeSelect
              value={form.emails}
              onChange={(event) => set({ emails: Number(event.target.value) })}
            >
              {EMAIL_COUNTS.map((count) => (
                <option key={count} value={count}>
                  {count === 1
                    ? '1 email'
                    : `1 email + ${count - 1} follow-up${count > 2 ? 's' : ''}`}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Language">
            <NativeSelect
              value={form.language}
              onChange={(event) => set({ language: event.target.value })}
            >
              {languages.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <div className="mt-5 space-y-3 text-sm">
          <p className="flex items-center gap-3">
            <Switch
              label="Write a personal first line for each lead"
              checked={form.firstLines}
              onChange={(firstLines) => set({ firstLines })}
            />
            Write a personal first line for each lead. You approve them.
          </p>
          <p className="flex items-center gap-3">
            <Switch
              label="Prepare an answer to each reply"
              checked={form.replyDrafts}
              onChange={(replyDrafts) => set({ replyDrafts })}
            />
            Prepare an answer to each reply. You approve them.
          </p>
        </div>
        <Button
          type="submit"
          size="lg"
          className="mt-6 w-full sm:w-auto"
          busy={start.isPending}
          disabled={form.goal.trim().length < MIN_GOAL}
        >
          <Bot size={16} aria-hidden /> Start the Agents
        </Button>
      </form>
    </Card>
  );
}
