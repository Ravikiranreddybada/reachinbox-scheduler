'use client';
import { X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EMAIL_RE } from '@/lib/format';

/** A list of short values. Enter or a comma adds the typed text. */
export function TagInput({
  label,
  value,
  onChange,
  email = false,
  max,
}: {
  label: string;
  value: string[];
  onChange: (value: string[]) => void;
  email?: boolean;
  max: number;
}) {
  const [text, setText] = useState('');
  function add() {
    const item = email ? text.trim().toLowerCase() : text.trim().slice(0, 40);
    if (!item) return;
    if (email && !EMAIL_RE.test(item)) return void toast.error('Enter a valid email.');
    if (value.length >= max) return void toast.error(`Use up to ${max}.`);
    if (!value.includes(item)) onChange([...value, item]);
    setText('');
  }
  return (
    <div className="flex min-h-11 w-full flex-wrap items-center gap-1.5 rounded-lg bg-panel px-2 py-1.5 focus-within:ring-1 focus-within:ring-primary-500 sm:w-72">
      {value.map((item) => (
        <span
          key={item}
          className="flex max-w-full items-center gap-1 rounded-md bg-neutral-200 px-2 py-1 text-xs"
        >
          <span className="truncate">{item}</span>
          <button
            type="button"
            aria-label={`Remove ${item}`}
            onClick={() => onChange(value.filter((other) => other !== item))}
          >
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        aria-label={label}
        value={text}
        placeholder={value.length ? '' : email ? 'name@example.com' : 'Add'}
        className="min-w-20 flex-1 bg-transparent px-1 py-1 text-sm outline-none"
        onChange={(event) => setText(event.target.value)}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          } else if (event.key === 'Backspace' && !text) onChange(value.slice(0, -1));
        }}
      />
    </div>
  );
}
