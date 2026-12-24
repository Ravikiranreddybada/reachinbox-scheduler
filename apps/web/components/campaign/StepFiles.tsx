'use client';
import { Paperclip, X } from 'lucide-react';
import { useRef } from 'react';
import { uploadAttachment } from '@/lib/api';
import { useAction } from '@/lib/query';
import type { AttachmentInfo } from '@/lib/types';
import { Button, IconButton } from '../ui/primitives';

const MAX_FILES = 5;
const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Files that go out with one version of a step. */
export function StepFiles({
  files,
  locked,
  onChange,
}: {
  files: AttachmentInfo[];
  locked: boolean;
  onChange: (files: AttachmentInfo[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useAction(
    async (picked: File[]) => {
      if (files.length + picked.length > MAX_FILES) {
        throw new Error(`One email can have up to ${MAX_FILES} files.`);
      }
      return Promise.all(picked.map(uploadAttachment));
    },
    { onSuccess: (added) => onChange([...files, ...added]) },
  );
  if (locked && !files.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {files.map((file) => (
        <span
          key={file.id}
          className="flex items-center gap-2 rounded-lg bg-panel py-1 pr-1 pl-3 text-xs"
        >
          <span className="max-w-48 truncate">{file.filename}</span>
          <span className="text-neutral-500">{size(file.size)}</span>
          {!locked && (
            <IconButton
              label={`Remove ${file.filename}`}
              className="size-6"
              onClick={() => onChange(files.filter((item) => item.id !== file.id))}
            >
              <X size={12} />
            </IconButton>
          )}
        </span>
      ))}
      {!locked && files.length < MAX_FILES && (
        <Button
          size="sm"
          variant="soft"
          busy={upload.isPending}
          onClick={() => input.current?.click()}
        >
          <Paperclip size={13} aria-hidden /> Attach File
        </Button>
      )}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Choose files to attach"
        onChange={({ target }) => {
          const picked = [...(target.files ?? [])];
          if (picked.length) upload.mutate(picked);
          target.value = '';
        }}
      />
      {files.length > 0 && (
        <span className="text-xs text-neutral-500">
          Files in a first cold email can hurt delivery. A link is often better.
        </span>
      )}
    </div>
  );
}
