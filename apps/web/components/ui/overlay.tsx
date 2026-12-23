'use client';
import { ChevronDown, X } from 'lucide-react';
import { Dialog, DropdownMenu, Popover as RadixPopover } from 'radix-ui';
import { type ReactNode, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './primitives';

const pop =
  'z-50 rounded-xl border border-line/70 bg-card p-1.5 text-ink shadow-card data-[state=open]:animate-[menu-in_.18s_ease-out] origin-top';

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(value) => !value && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#01081166] backdrop-blur-[6px] data-[state=closed]:animate-[fade-out_.15s] data-[state=open]:animate-[fade-in_.2s]" />
        <Dialog.Content
          className={cn(
            'fixed top-1/2 left-1/2 z-50 flex max-h-[90dvh] w-[calc(100vw-24px)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl bg-card p-6 shadow-[0_0_60px_#ffffff14] outline-none data-[state=closed]:animate-[fade-out_.15s] data-[state=open]:animate-[modal-in_.3s_cubic-bezier(.22,1,.36,1)]',
            className,
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line/70 pb-3">
            <div>
              <Dialog.Title className="text-base font-semibold">{title}</Dialog.Title>
              <Dialog.Description
                className={description ? 'mt-1 text-sm text-neutral-600' : 'sr-only'}
              >
                {description ?? title}
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close"
              className="rounded-md p-1 text-neutral-600 transition-colors hover:bg-neutral-200 hover:text-ink"
            >
              <X size={16} />
            </Dialog.Close>
          </div>
          <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 py-4">{children}</div>
          {footer && (
            <div className="flex items-center justify-end gap-3 border-t border-line/70 pt-4">
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Asks before a change that cannot be undone. */
export function Confirm({
  open,
  onClose,
  onConfirm,
  title,
  message,
  action,
  busy,
  danger = true,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  action: string;
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>
            {action}
          </Button>
        </>
      }
    >
      <p className="text-sm text-neutral-700">{message}</p>
    </Modal>
  );
}

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
}

export function Menu({
  trigger,
  items,
  align = 'end',
}: {
  trigger: ReactNode;
  items: Array<MenuItem | false | null | undefined>;
  align?: 'start' | 'end' | 'center';
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          sideOffset={6}
          className={cn(pop, 'max-h-80 min-w-44 overflow-y-auto')}
        >
          {items
            .filter((item): item is MenuItem => Boolean(item))
            .map((item) => (
              <DropdownMenu.Item
                key={item.label}
                disabled={item.disabled}
                onSelect={item.onSelect}
                className={cn(
                  'flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-neutral-200',
                  item.danger && 'text-error-600',
                  item.active && 'bg-neutral-200 font-semibold',
                )}
              >
                {item.icon}
                {item.label}
              </DropdownMenu.Item>
            ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A one-choice menu that shows the current value on its button. */
export function Picker<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: string }>;
  label: string;
  className?: string;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <Menu
      trigger={
        <button
          type="button"
          aria-label={`${label}: ${current?.label ?? ''}`}
          className={cn(
            'inline-flex h-9 items-center justify-between gap-2 rounded-lg bg-panel px-3 text-sm font-semibold whitespace-nowrap transition-colors hover:bg-neutral-200',
            className,
          )}
        >
          <span className="truncate">{current?.label ?? label}</span>
          <ChevronDown size={14} className="shrink-0" aria-hidden />
        </button>
      }
      items={options.map((option) => ({
        label: option.label,
        active: option.value === value,
        onSelect: () => onChange(option.value),
      }))}
    />
  );
}

export function Popover({
  trigger,
  children,
  align = 'end',
  className,
}: {
  trigger: ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'start' | 'end' | 'center';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <RadixPopover.Root open={open} onOpenChange={setOpen}>
      <RadixPopover.Trigger asChild>{trigger}</RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content
          align={align}
          sideOffset={8}
          collisionPadding={12}
          className={cn(pop, 'p-4', className)}
        >
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
