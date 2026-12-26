'use client';
import { type FormEvent, useState } from 'react';
import { EMAIL_RE } from '@/lib/format';
import { LEAD_FIELDS } from '@/lib/leadCsv';
import type { Lead } from '@/lib/models';
import { useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Field, Input } from '../ui/primitives';

const FIELDS = LEAD_FIELDS.filter((item) => item.value !== 'custom' && item.value !== 'skip');
type Values = Record<string, string>;
export type LeadChange = Record<string, string | Record<string, string>>;

/** Adds one lead, or edits the given one. */
export function LeadForm({
  open,
  onClose,
  lead,
  save,
}: {
  open: boolean;
  onClose: () => void;
  lead?: Lead;
  save: (values: LeadChange) => Promise<unknown>;
}) {
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(
      FIELDS.map(({ value }) => [value, String(lead?.[value as keyof Lead] ?? '')]),
    ),
  );
  const [custom, setCustom] = useState<Values>(() => ({ ...lead?.custom }));
  const [touched, setTouched] = useState(false);
  const valid = EMAIL_RE.test((values.email ?? '').trim());
  const run = useAction(
    // The API replaces all custom fields at once, so the full set goes with an edit.
    () => save(Object.keys(custom).length ? { ...values, custom } : values),
    {
      success: lead ? 'Lead saved.' : 'Lead added.',
      onSuccess: () => {
        if (!lead) setValues({});
        setTouched(false);
        onClose();
      },
    },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (valid) run.mutate();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={lead ? 'Edit Lead' : 'Add Lead Manually'}
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="lead-form" busy={run.isPending}>
            {lead ? 'Save' : 'Add Lead'}
          </Button>
        </>
      }
    >
      <form id="lead-form" noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(({ value, label }) => (
          <Field
            key={value}
            label={label}
            className={value === 'email' ? 'sm:col-span-2' : undefined}
            error={value === 'email' && touched && !valid ? 'Enter a valid email.' : undefined}
          >
            <Input
              type={value === 'email' ? 'email' : 'text'}
              value={values[value] ?? ''}
              onChange={(event) =>
                setValues((current) => ({ ...current, [value]: event.target.value }))
              }
            />
          </Field>
        ))}
        {Object.keys(custom).map((name) => (
          <Field key={`custom:${name}`} label={name}>
            <Input
              maxLength={1000}
              value={custom[name] ?? ''}
              onChange={(event) =>
                setCustom((current) => ({ ...current, [name]: event.target.value }))
              }
            />
          </Field>
        ))}
      </form>
    </Modal>
  );
}
