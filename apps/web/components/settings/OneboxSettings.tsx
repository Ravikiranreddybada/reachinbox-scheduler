'use client';
import { ArrowDown, ArrowUp, PenLine, Plus, Tag as TagIcon, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { cn } from '@/lib/cn';
import { type Account, type AccountSettings, TAG_COLORS, type TagColor } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { COLOR_CLASS, tagColorName } from '../onebox/folders';
import { Load } from '../ui/feedback';
import { Menu, Popover } from '../ui/overlay';
import { Button, Checkbox, Field, IconButton, Input, NativeSelect } from '../ui/primitives';
import { Group } from './SettingsFrame';

type Change = Partial<AccountSettings>;

function CalendarLink({
  settings,
  save,
}: {
  settings: AccountSettings;
  save: (c: Change) => void;
}) {
  const [url, setUrl] = useState(settings.calendarUrl);
  const valid = url.trim() === '' || /^https:\/\/\S+$/i.test(url.trim());
  return (
    <form
      className="flex max-w-xl flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) save({ calendarUrl: url.trim() });
      }}
    >
      <Field label="Booking link" className="min-w-64 flex-1">
        <Input
          type="url"
          inputMode="url"
          placeholder="https://cal.example.com/you"
          maxLength={500}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={!valid}
        />
      </Field>
      <Button type="submit" disabled={!valid}>
        Save
      </Button>
      <p className="w-full text-xs text-neutral-600">
        The reply editor gets a Calendar Link button, and AI answers offer this link when a lead
        wants to meet. Leave it empty to turn both off.
      </p>
    </form>
  );
}

function Rename({ tag, onRename }: { tag: string; onRename: (to: string) => void }) {
  const [name, setName] = useState(tag);
  return (
    <Popover
      align="end"
      className="w-64"
      trigger={
        <IconButton label={`Rename tag ${tag}`} className="size-8">
          <PenLine size={13} />
        </IconButton>
      }
    >
      {(done) => (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && name.trim() !== tag) onRename(name.trim());
            done();
          }}
        >
          <Field label="New name">
            <Input maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Button type="submit" className="mt-3 w-full">
            Rename Everywhere
          </Button>
        </form>
      )}
    </Popover>
  );
}

function Tags({ settings, save }: { settings: AccountSettings; save: (c: Change) => void }) {
  const [name, setName] = useState('');
  const rename = useAction(
    ({ from, to }: { from: string; to: string }) =>
      send<{ renamed: number }>('POST', '/threads/tags/rename', { from, to }),
    { success: (result) => `Renamed in ${result.renamed} conversations.` },
  );
  const { tags, positiveTags, meetingTags, tagColors, tagStages, pipelineStages } = settings;
  const toggle = (list: string[], tag: string, on: boolean) =>
    on ? [...new Set([...list, tag])] : list.filter((item) => item !== tag);
  const without = <T,>(map: Record<string, T>, key: string) =>
    Object.fromEntries(Object.entries(map).filter(([name]) => name !== key));
  const add = (event: FormEvent) => {
    event.preventDefault();
    const tag = name.trim();
    if (!tag || tags.some((item) => item.toLowerCase() === tag.toLowerCase())) return;
    save({ tags: [...tags, tag] });
    setName('');
  };
  const remove = (tag: string) =>
    save({
      tags: tags.filter((item) => item !== tag),
      positiveTags: positiveTags.filter((item) => item !== tag),
      meetingTags: meetingTags.filter((item) => item !== tag),
      tagColors: without(tagColors, tag),
      tagStages: without(tagStages, tag),
    });
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-neutral-600">
            <tr>
              <th className="pb-2 font-medium">Tag</th>
              <th className="pb-2 font-medium">Interested</th>
              <th className="pb-2 font-medium">Meeting</th>
              <th className="pb-2 font-medium">Opens a deal at</th>
              <th className="pb-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {tags.map((tag) => {
              const color = tagColorName(tag, tagColors);
              return (
                <tr key={tag} className="border-t border-line/60">
                  <td className="py-2">
                    <span className="flex items-center gap-2">
                      <Menu
                        align="start"
                        trigger={
                          <button
                            type="button"
                            aria-label={`Colour of ${tag}: ${color}`}
                            className="rounded-md p-1 hover:bg-neutral-200"
                          >
                            <TagIcon
                              size={14}
                              fill="currentColor"
                              className={COLOR_CLASS[color]}
                              aria-hidden
                            />
                          </button>
                        }
                        items={TAG_COLORS.map((option: TagColor) => ({
                          label: option,
                          active: option === color,
                          icon: (
                            <TagIcon
                              size={13}
                              fill="currentColor"
                              className={COLOR_CLASS[option]}
                              aria-hidden
                            />
                          ),
                          onSelect: () => save({ tagColors: { ...tagColors, [tag]: option } }),
                        }))}
                      />
                      <span className="truncate font-medium">{tag}</span>
                    </span>
                  </td>
                  <td className="py-2">
                    <Checkbox
                      label={`${tag} counts as interested`}
                      checked={positiveTags.includes(tag)}
                      onChange={(on) => save({ positiveTags: toggle(positiveTags, tag, on) })}
                    />
                  </td>
                  <td className="py-2">
                    <Checkbox
                      label={`${tag} counts as a meeting`}
                      checked={meetingTags.includes(tag)}
                      onChange={(on) => save({ meetingTags: toggle(meetingTags, tag, on) })}
                    />
                  </td>
                  <td className="py-2">
                    <NativeSelect
                      aria-label={`Pipeline stage for ${tag}`}
                      className="h-8 max-w-44"
                      value={tagStages[tag] ?? ''}
                      onChange={(event) =>
                        save({
                          tagStages: event.target.value
                            ? { ...tagStages, [tag]: event.target.value }
                            : without(tagStages, tag),
                        })
                      }
                    >
                      <option value="">No deal</option>
                      {pipelineStages.map((stage) => (
                        <option key={stage} value={stage}>
                          {stage}
                        </option>
                      ))}
                    </NativeSelect>
                  </td>
                  <td className="py-2">
                    <div className="flex items-center justify-end gap-1">
                      <Rename tag={tag} onRename={(to) => rename.mutate({ from: tag, to })} />
                      <IconButton
                        label={`Remove tag ${tag}`}
                        className="size-8"
                        onClick={() => remove(tag)}
                      >
                        <X size={13} />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <form onSubmit={add} className="mt-3 flex max-w-sm gap-2">
        <Input
          aria-label="New tag"
          maxLength={40}
          placeholder="New tag"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || tags.length >= 30}>
          <Plus size={14} aria-hidden /> Add
        </Button>
      </form>
      <p className="mt-2 max-w-xl text-xs text-neutral-600">
        Interested tags make the lead an opportunity in analytics. Meeting tags count as meetings in
        the funnel. A tag with a stage opens a deal in the pipeline, or moves it forward; it never
        moves a deal back or reopens one that is won or lost.
      </p>
    </>
  );
}

function Stages({ settings, save }: { settings: AccountSettings; save: (c: Change) => void }) {
  const [name, setName] = useState('');
  const stages = settings.pipelineStages;
  const move = (index: number, by: number) => {
    const next = [...stages];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    save({ pipelineStages: next });
  };
  return (
    <>
      <ol className="max-w-md space-y-1.5">
        {stages.map((stage, index) => (
          <li
            key={stage}
            className="flex items-center gap-2 rounded-lg bg-panel px-3 py-1.5 text-sm"
          >
            <span className="w-5 text-xs text-neutral-500 tabular-nums">{index + 1}</span>
            <span className="flex-1 truncate">{stage}</span>
            <IconButton
              label={`Move ${stage} up`}
              className="size-7"
              disabled={index === 0}
              onClick={() => move(index, -1)}
            >
              <ArrowUp size={13} />
            </IconButton>
            <IconButton
              label={`Move ${stage} down`}
              className="size-7"
              disabled={index === stages.length - 1}
              onClick={() => move(index, 1)}
            >
              <ArrowDown size={13} />
            </IconButton>
            <IconButton
              label={`Remove stage ${stage}`}
              className={cn('size-7', stages.length === 1 && 'invisible')}
              onClick={() => save({ pipelineStages: stages.filter((item) => item !== stage) })}
            >
              <X size={13} />
            </IconButton>
          </li>
        ))}
      </ol>
      <form
        className="mt-3 flex max-w-sm gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const stage = name.trim();
          if (!stage || stages.includes(stage)) return;
          save({ pipelineStages: [...stages, stage] });
          setName('');
        }}
      >
        <Input
          aria-label="New stage"
          maxLength={40}
          placeholder="New stage"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || stages.length >= 12}>
          <Plus size={14} aria-hidden /> Add
        </Button>
      </form>
      <p className="mt-2 max-w-xl text-xs text-neutral-600">
        Open deals move through these stages in order. Won and lost are set on the deal itself.
      </p>
    </>
  );
}

export function OneboxSettings() {
  const account = useApi<Account>('/account');
  const save = useAction((change: Change) => send('PATCH', '/account', { settings: change }), {
    success: 'Settings saved.',
  });
  return (
    <Load query={account}>
      {({ settings }) => (
        <>
          <Group title="Calendar Link">
            <CalendarLink key={settings.calendarUrl} settings={settings} save={save.mutate} />
          </Group>
          <Group title="Tags">
            <Tags settings={settings} save={save.mutate} />
          </Group>
          <Group title="Pipeline Stages">
            <Stages settings={settings} save={save.mutate} />
          </Group>
        </>
      )}
    </Load>
  );
}
