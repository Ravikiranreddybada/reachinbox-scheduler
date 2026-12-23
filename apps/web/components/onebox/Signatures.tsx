'use client';
import { PenLine, Plus } from 'lucide-react';
import { useState } from 'react';
import { plainText } from '@/lib/content';
import type { List, Signature } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { MailEditor } from '../editor/MailEditor';
import { Load } from '../ui/feedback';
import { Confirm, Modal } from '../ui/overlay';
import { Badge, Button, Card, Field, Input, Switch } from '../ui/primitives';

function SignatureForm({
  signature,
  first,
  onClose,
}: {
  signature?: Signature;
  first: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState(signature?.name ?? '');
  const [body, setBody] = useState(signature?.body ?? '');
  const [isDefault, setDefault] = useState(signature?.isDefault ?? first);
  const save = useAction(
    () => {
      const values = { name: name.trim(), body, isDefault };
      return signature
        ? send('PUT', `/signatures/${signature.id}`, values)
        : send('POST', '/signatures', values);
    },
    { success: 'Signature saved.', onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={signature ? 'Edit Signature' : 'New Signature'}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            busy={save.isPending}
            disabled={!name.trim() || !plainText(body).trim()}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      <Field label="Name" className="mb-4">
        <Input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <MailEditor
        value={body}
        onChange={setBody}
        variables={false}
        placeholder="Your name, role and company."
      />
      <label className="mt-4 flex items-center gap-3 text-sm">
        <Switch label="Use for all replies" checked={isDefault} onChange={setDefault} /> Use for all
        replies
      </label>
    </Modal>
  );
}

export function Signatures() {
  const query = useApi<List<Signature>>('/signatures');
  const [form, setForm] = useState<{ signature?: Signature } | null>(null);
  const [deleting, setDeleting] = useState<Signature | null>(null);
  const remove = useAction((id: string) => send('DELETE', `/signatures/${id}`), {
    success: 'Signature deleted.',
    onSuccess: () => setDeleting(null),
  });
  return (
    <div className="p-2">
      <div className="mb-4 flex items-center justify-between border-b border-line/70 pb-3">
        <h2 className="text-lg font-semibold">Signatures</h2>
        <Button variant="soft" onClick={() => setForm({})}>
          <Plus size={15} aria-hidden /> New Signature
        </Button>
      </div>
      <Load query={query}>
        {({ items }) =>
          items.length ? (
            <ul className="grid gap-3 lg:grid-cols-2">
              {items.map((signature) => (
                <li key={signature.id}>
                  <Card className="p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <b className="truncate font-semibold">{signature.name}</b>
                      {signature.isDefault && <Badge tone="primary">Default</Badge>}
                      <span className="ml-auto flex">
                        <Button size="sm" variant="ghost" onClick={() => setForm({ signature })}>
                          Edit
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(signature)}>
                          Delete
                        </Button>
                      </span>
                    </div>
                    <div
                      className="prose-mail text-sm text-neutral-700"
                      // Cleaned by the API before it is stored.
                      dangerouslySetInnerHTML={{ __html: signature.body }}
                    />
                  </Card>
                </li>
              ))}
            </ul>
          ) : (
            <Card className="flex flex-col items-center gap-1 py-12 text-center">
              <PenLine size={22} className="mb-2 text-neutral-500" aria-hidden />
              <b>No signatures yet</b>
              <p className="mb-3 text-sm text-neutral-600">
                The default signature is added to each reply that you write.
              </p>
              <Button variant="soft" onClick={() => setForm({})}>
                <Plus size={15} aria-hidden /> New Signature
              </Button>
            </Card>
          )
        }
      </Load>
      {form && (
        <SignatureForm {...form} first={!query.data?.items.length} onClose={() => setForm(null)} />
      )}
      <Confirm
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        busy={remove.isPending}
        title={`Delete "${deleting?.name ?? ''}"?`}
        message="Emails that were sent already do not change."
        action="Delete"
      />
    </div>
  );
}
