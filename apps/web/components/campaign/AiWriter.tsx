'use client';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { send, useAction } from '@/lib/query';
import { Modal } from '../ui/overlay';
import { Button, Field, Input, NativeSelect, Textarea } from '../ui/primitives';

interface Draft {
  subject: string;
  body: string;
}
export interface WrittenStep extends Draft {
  waitDays: number;
}
const COUNTS = [1, 2, 3, 4, 5, 6, 7];
const MIN_OFFER = 10;

/** Writes the whole sequence for an empty campaign, or one email when steps exist. */
export function AiWriter({
  open,
  onClose,
  whole,
  step,
  earlier,
  languages,
  language,
  onLanguage,
  onDraft,
  onSequence,
}: {
  open: boolean;
  onClose: () => void;
  whole: boolean;
  step: number;
  /** The text of the emails before this one. */
  earlier: string;
  languages: string[];
  language: string;
  onLanguage: (value: string) => void;
  onDraft: (draft: Draft) => void;
  onSequence: (steps: WrittenStep[]) => void;
}) {
  const [offer, setOffer] = useState('');
  const [audience, setAudience] = useState('');
  const [emails, setEmails] = useState(3);
  const write = useAction(async () => {
    const brief = { offer: offer.trim(), audience: audience.trim(), language };
    if (whole) {
      const { steps } = await send<{ steps: WrittenStep[] }>('POST', '/ai/steps', {
        ...brief,
        emails,
      });
      onSequence(steps);
    } else {
      onDraft(await send<Draft>('POST', '/ai/sequence', { ...brief, step, earlier }));
    }
    onClose();
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Write with AI"
      description="You get a draft that uses the facts in your knowledge base. Read it and change it before you launch."
      footer={
        <Button
          busy={write.isPending}
          disabled={offer.trim().length < MIN_OFFER}
          onClick={() => write.mutate()}
        >
          <Sparkles size={14} aria-hidden /> {whole ? 'Write the Sequence' : 'Write Draft'}
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="What do you offer?" hint="10 characters or more">
          <Textarea
            value={offer}
            maxLength={2000}
            onChange={(event) => setOffer(event.target.value)}
          />
        </Field>
        <Field label="Who gets the email?">
          <Input
            value={audience}
            maxLength={500}
            onChange={(event) => setAudience(event.target.value)}
          />
        </Field>
        {whole && (
          <Field label="How many emails?">
            <NativeSelect
              value={emails}
              onChange={(event) => setEmails(Number(event.target.value))}
            >
              {COUNTS.map((count) => (
                <option key={count}>{count}</option>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field label="Language">
          <NativeSelect value={language} onChange={(event) => onLanguage(event.target.value)}>
            {languages.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </NativeSelect>
        </Field>
      </div>
    </Modal>
  );
}
