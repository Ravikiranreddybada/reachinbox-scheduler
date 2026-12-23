'use client';
import { cva, type VariantProps } from 'class-variance-authority';
import { Check, Loader2, Search } from 'lucide-react';
import { motion } from 'motion/react';
import { Checkbox as RadixCheckbox, Switch as RadixSwitch } from 'radix-ui';
import { type ComponentProps, type ReactNode, type Ref, useEffect, useId, useRef } from 'react';
import { cn } from '@/lib/cn';

const button = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-[background,color,opacity,transform] duration-200 active:scale-[.98] disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'bg-[#2a6bef] text-white hover:bg-[#1754cf]',
        soft: 'bg-neutral-200 text-ink hover:bg-neutral-300',
        panel: 'bg-panel text-ink hover:bg-neutral-200',
        ghost: 'text-neutral-600 hover:bg-neutral-100 hover:text-ink',
        outline: 'border border-line text-ink hover:bg-neutral-100',
        invert: 'bg-neutral-900 text-neutral-50 hover:bg-neutral-800',
        danger: 'bg-[#c00814] text-white hover:bg-[#98020c]',
      },
      size: { sm: 'h-8 px-3 text-xs', md: 'h-9 px-4 text-sm', lg: 'h-11 px-5 text-sm' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);
type ButtonStyle = VariantProps<typeof button>;
export const buttonClass = (style: ButtonStyle = {}, className?: string) =>
  cn(button(style), className);

export function Button({
  variant,
  size,
  busy,
  className,
  children,
  disabled,
  ...props
}: ComponentProps<'button'> & ButtonStyle & { busy?: boolean }) {
  return (
    <button
      type="button"
      className={cn(button({ variant, size }), className)}
      disabled={disabled || busy}
      aria-busy={busy}
      {...props}
    >
      {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** A square icon button. The label is required, because an icon has no text. */
export function IconButton({
  label,
  active,
  className,
  ...props
}: ComponentProps<'button'> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'grid size-9 shrink-0 place-items-center rounded-lg text-neutral-600 transition-colors duration-200 hover:bg-neutral-200 hover:text-ink disabled:pointer-events-none disabled:opacity-40',
        active && 'bg-primary-200 text-primary-700',
        className,
      )}
      {...props}
    />
  );
}

const field =
  'w-full rounded-lg border border-line/50 bg-panel px-3 text-sm text-ink outline-none transition-[border,box-shadow] duration-200 placeholder:text-neutral-500 hover:border-line focus:border-primary-500 aria-invalid:border-error-500 disabled:opacity-60';

export const Input = ({ className, ...props }: ComponentProps<'input'>) => (
  <input className={cn(field, 'h-11', className)} {...props} />
);
export const Textarea = ({ className, ...props }: ComponentProps<'textarea'>) => (
  <textarea className={cn(field, 'min-h-24 py-2.5', className)} {...props} />
);
export const NativeSelect = ({ className, ...props }: ComponentProps<'select'>) => (
  <select className={cn(field, 'h-11 pr-2', className)} {...props} />
);

export function Field({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-neutral-600">{hint}</span>}
      {error && (
        <span role="alert" className="mt-1 block text-xs text-error-600">
          {error}
        </span>
      )}
    </label>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search',
  className,
  shortcut = 's',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  shortcut?: string | null;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!shortcut) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.toLowerCase() !== shortcut)
        return;
      if (target.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      event.preventDefault();
      ref.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);
  return (
    <div className={cn('relative w-full sm:w-56', className)}>
      <Search
        size={14}
        className="absolute top-1/2 left-3 -translate-y-1/2 text-neutral-500"
        aria-hidden
      />
      <input
        ref={ref}
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cn(field, 'h-9 pr-9 pl-9')}
      />
      {shortcut && !value && (
        <kbd className="pointer-events-none absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded bg-neutral-200 text-[11px] text-neutral-600 uppercase">
          {shortcut}
        </kbd>
      )}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <RadixSwitch.Root
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      disabled={disabled}
      className="relative h-[18px] w-9 shrink-0 rounded-full border border-neutral-300 bg-neutral-200 transition-colors duration-200 data-[state=checked]:border-[#2a6bef] data-[state=checked]:bg-[#2a6bef] disabled:opacity-50"
    >
      <RadixSwitch.Thumb className="block h-3.5 w-[18px] translate-x-px rounded-full bg-black transition-transform duration-200 data-[state=checked]:translate-x-[15px]" />
    </RadixSwitch.Root>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean | 'indeterminate';
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <RadixCheckbox.Root
      checked={checked}
      onCheckedChange={(value) => onChange(value === true)}
      aria-label={label}
      className="grid size-4 shrink-0 place-items-center rounded-[3px] border border-neutral-500 transition-colors data-[state=checked]:border-[#2a6bef] data-[state=checked]:bg-[#2a6bef] data-[state=indeterminate]:bg-neutral-400"
    >
      <RadixCheckbox.Indicator>
        <Check size={12} strokeWidth={3} className="text-white" />
      </RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
  );
}

/** Pill tabs with one moving highlight. */
export function PillTabs<T extends string>({
  value,
  onChange,
  items,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  items: ReadonlyArray<{ value: T; label: string }>;
  label: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn('flex max-w-full gap-1 overflow-x-auto rounded-xl bg-panel p-1', className)}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={cn(
              'relative flex-1 rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
              active ? 'text-ink' : 'text-neutral-500 hover:text-ink',
            )}
          >
            {active && (
              <motion.span
                layoutId={id}
                className="absolute inset-0 rounded-lg bg-canvas shadow-sm"
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              />
            )}
            <span className="relative">{item.label}</span>
          </button>
        );
      })}
    </div>
  );
}

const tones = {
  neutral: 'bg-neutral-200 text-neutral-700',
  success: 'bg-success-100 text-success-600',
  warning: 'bg-warning-100 text-warning-600',
  error: 'bg-error-100 text-error-600',
  primary: 'bg-primary-100 text-primary-700',
};
export type Tone = keyof typeof tones;
export const Badge = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) => (
  <span
    className={cn(
      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
      tones[tone],
    )}
  >
    {children}
  </span>
);

export const Card = ({
  className,
  ref,
  ...props
}: ComponentProps<'div'> & { ref?: Ref<HTMLDivElement> }) => (
  <div
    ref={ref}
    className={cn('rounded-2xl border border-line/60 bg-card', className)}
    {...props}
  />
);
