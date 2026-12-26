'use client';
import { FileText, Plus } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { plainText } from '@/lib/content';
import type { List, Template } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { MailEditor } from '../editor/MailEditor';
import { Empty, Load } from '../ui/feedback';
import { Confirm } from '../ui/overlay';
import { Badge, Button, Card, Field, Input, SearchInput } from '../ui/primitives';

const BLANK = { name: '', category: 'Custom', subject: '', body: '' };

function TemplateForm({
  template,
  onDone,
  onCancel,
}: {
  template?: Template;
  onDone: (id: string) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState(
    template
      ? {
          name: template.name,
          category: template.category,
          subject: template.subject,
          body: template.body,
        }
      : BLANK,
  );
  const [confirming, setConfirming] = useState(false);
  const save = useAction(
    () =>
      template
        ? send<{ id: string }>('PUT', `/templates/${template.id}`, values)
        : send<{ id: string }>('POST', '/templates', values),
    { success: 'Template saved.', onSuccess: ({ id }) => onDone(id) },
  );
  const remove = useAction(() => send('DELETE', `/templates/${template?.id}`), {
    success: 'Template deleted.',
    onSuccess: onCancel,
  });
  const bind = (field: 'name' | 'category' | 'subject') => ({
    value: values[field],
    onChange: (event: { target: { value: string } }) =>
      setValues({ ...values, [field]: event.target.value }),
  });
  return (
    <Card className="p-5">
      <div className="mb-4 grid gap-4 sm:grid-cols-[1fr_200px]">
        <Field label="Template Name">
          <Input maxLength={120} placeholder="Enter template name" {...bind('name')} />
        </Field>
        <Field label="Category">
          <Input maxLength={60} {...bind('category')} />
        </Field>
        <Field label="Subject" className="sm:col-span-2">
          <Input maxLength={998} placeholder="Enter subject" {...bind('subject')} />
        </Field>
      </div>
      <MailEditor
        className="min-h-80"
        value={values.body}
        onChange={(body) => setValues((current) => ({ ...current, body }))}
      />
      <div className="mt-4 flex items-center gap-2">
        {template && (
          <Button variant="ghost" onClick={() => setConfirming(true)}>
            Delete
          </Button>
        )}
        <span className="ml-auto" />
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          busy={save.isPending}
          disabled={!values.name.trim() || !plainText(values.body)}
          onClick={() => save.mutate()}
        >
          Save Changes
        </Button>
      </div>
      <Confirm
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => remove.mutate()}
        busy={remove.isPending}
        title={`Delete "${template?.name ?? ''}"?`}
        message="Campaigns that used this template keep their text."
        action="Delete"
      />
    </Card>
  );
}

export function Templates() {
  const query = useApi<List<Template>>('/templates');
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [search, setSearch] = useState('');
  return (
    <Load query={query}>
      {({ items }) => {
        if (!items.length && open !== 'new') {
          return (
            <Empty
              title="No Templates Added Yet"
              text="Write a text one time, then use it in campaigns and tests."
            >
              <Button onClick={() => setOpen('new')}>
                <Plus size={15} aria-hidden /> Add New
              </Button>
            </Empty>
          );
        }
        const words = search.trim().toLowerCase();
        const shown = items.filter((item) =>
          `${item.name} ${item.category} ${item.subject}`.toLowerCase().includes(words),
        );
        const template = items.find((item) => item.id === open);
        return (
          <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
            <div>
              <div className="mb-3 flex gap-2">
                <SearchInput className="sm:w-full" value={search} onChange={setSearch} />
                <Button aria-label="Add new template" onClick={() => setOpen('new')}>
                  <Plus size={15} aria-hidden />
                </Button>
              </div>
              <ul className="space-y-1.5">
                {shown.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={open === item.id}
                      onClick={() => setOpen(item.id)}
                      className={cn(
                        'w-full rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-panel',
                        open === item.id && 'bg-panel',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <b className="truncate font-semibold">{item.name}</b>
                        <Badge>{item.category}</Badge>
                      </span>
                      <span className="block truncate text-xs text-neutral-600">
                        {item.subject || 'No subject'}
                      </span>
                    </button>
                  </li>
                ))}
                {!shown.length && (
                  <li className="py-6 text-center text-sm text-neutral-600">No template found.</li>
                )}
              </ul>
            </div>
            {open === 'new' || template ? (
              <TemplateForm
                key={open}
                template={template}
                onDone={setOpen}
                onCancel={() => setOpen(null)}
              />
            ) : (
              <Card className="grid min-h-80 place-items-center text-sm text-neutral-600">
                <span className="flex flex-col items-center gap-2">
                  <FileText size={22} aria-hidden /> Choose a template, or add a new one.
                </span>
              </Card>
            )}
          </div>
        );
      }}
    </Load>
  );
}
