'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Plus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ago } from '@/lib/dates';
import type { MemberRole, Workspace, WorkspaceInvite, WorkspaceRole } from '@/lib/models';
import { send, useAction, useApi } from '@/lib/query';
import { useApp } from '../AppProvider';
import { Load } from '../ui/feedback';
import { Confirm, Menu, Modal } from '../ui/overlay';
import {
  Badge,
  Button,
  Field,
  IconButton,
  Input,
  NativeSelect,
  SearchInput,
} from '../ui/primitives';

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  MEMBER: 'Member',
  VIEWER: 'Viewer',
};
const ROLE_HELP: Record<MemberRole, string> = {
  ADMIN: 'Everything, and adds or removes members.',
  MEMBER: 'Campaigns, leads, mailboxes and replies. Not keys, webhooks or members.',
  VIEWER: 'Reads only. Cannot send or change anything.',
};
const MEMBER_ROLES: MemberRole[] = ['ADMIN', 'MEMBER', 'VIEWER'];

function RoleSelect({
  value,
  onChange,
  label,
}: {
  value: MemberRole;
  onChange: (role: MemberRole) => void;
  label: string;
}) {
  return (
    <NativeSelect
      aria-label={label}
      className="w-32 shrink-0"
      value={value}
      onChange={(event) => onChange(event.target.value as MemberRole)}
    >
      {MEMBER_ROLES.map((role) => (
        <option key={role} value={role}>
          {ROLE_LABELS[role]}
        </option>
      ))}
    </NativeSelect>
  );
}

function NameForm({ workspace, onClose }: { workspace?: Workspace; onClose: () => void }) {
  const [name, setName] = useState(workspace?.name ?? '');
  const save = useAction(
    () =>
      workspace
        ? send('PATCH', `/workspaces/${workspace.id}`, { name: name.trim() })
        : send('POST', '/workspaces', { name: name.trim() }),
    { success: workspace ? 'Workspace renamed.' : 'Workspace created.', onSuccess: onClose },
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={workspace ? 'Rename Workspace' : 'Add New Workspace'}
      description={
        workspace ? undefined : 'A workspace has its own accounts, leads, campaigns and replies.'
      }
      footer={
        <Button type="submit" form="workspace" busy={save.isPending} disabled={!name.trim()}>
          {workspace ? 'Save' : 'Create Workspace'}
        </Button>
      }
    >
      <form id="workspace" onSubmit={submit}>
        <Field label="Workspace Name">
          <Input
            autoFocus
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
    </Modal>
  );
}

/** `invite` is set when the person has no account yet. */
interface AddAnswer {
  invite?: WorkspaceInvite;
  /** The address the email left from. Null: nothing here can send it. */
  sentFrom?: string | null;
  link?: string | null;
}

function ShareLink({ email, link }: { email: string; link: string }) {
  const copy = useAction(() => navigator.clipboard.writeText(link), { success: 'Link copied.' });
  return (
    <div role="status" className="mb-4 rounded-lg bg-neutral-100 p-3 text-sm">
      <p>
        No connected mailbox can send this invite, so no email was sent. Give this link to {email}{' '}
        yourself.
      </p>
      <div className="mt-2 flex gap-2">
        <Input readOnly aria-label="Invite link" value={link} onFocus={(e) => e.target.select()} />
        <Button variant="soft" size="lg" onClick={() => copy.mutate()}>
          Copy
        </Button>
      </div>
    </div>
  );
}

function DeleteWorkspace({
  workspace,
  active,
  onClose,
}: {
  workspace: Workspace;
  active: boolean;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const router = useRouter();
  const { reloadUser, refresh } = useApp();
  const remove = useAction(() => send('DELETE', `/workspaces/${workspace.id}`), {
    success: 'Workspace deleted.',
    onSuccess: () => {
      onClose();
      if (!active) return;
      // The server is back in the personal workspace, so nothing from the old one may stay.
      client.removeQueries();
      void reloadUser();
      refresh();
      router.push('/home');
    },
  });
  return (
    <Confirm
      open
      onClose={onClose}
      onConfirm={() => remove.mutate()}
      busy={remove.isPending}
      title={`Delete ${workspace.name}?`}
      message="This deletes its mailboxes, leads, campaigns, replies, keys and webhooks for every member. Emails that wait are not sent. You cannot undo this."
      action="Delete Workspace"
    />
  );
}

function Members({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('MEMBER');
  const path = `/workspaces/${workspace.id}/members`;
  const [unsent, setUnsent] = useState<{ email: string; link: string } | null>(null);
  const add = useAction(() => send<AddAnswer>('POST', path, { email: email.trim(), role }), {
    success: ({ invite, sentFrom }) => {
      if (!invite) return 'Member added.';
      return sentFrom
        ? `Invite is on its way to ${invite.email} from ${sentFrom}.`
        : 'Invite made. No email was sent.';
    },
    onSuccess: ({ invite, link }) => {
      setEmail('');
      setUnsent(invite && link ? { email: invite.email, link } : null);
    },
  });
  const cancel = useAction(
    (id: string) => send('DELETE', `/workspaces/${workspace.id}/invites/${id}`),
    { success: 'Invite cancelled.', onSuccess: () => setUnsent(null) },
  );
  const change = useAction(
    ({ id, role }: { id: string; role: MemberRole }) => send('PATCH', `${path}/${id}`, { role }),
    { success: 'Role changed.' },
  );
  const remove = useAction((id: string) => send('DELETE', `${path}/${id}`), {
    success: 'Member removed.',
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (email.trim()) add.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Manage Members"
      description={`${workspace.name}. ${ROLE_LABELS[role]}: ${ROLE_HELP[role]}`}
    >
      <form onSubmit={submit} className="mb-4 flex gap-2">
        <Input
          type="email"
          aria-label="Email of the member"
          placeholder="Their email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <RoleSelect label="Role of the new member" value={role} onChange={setRole} />
        <Button type="submit" size="lg" busy={add.isPending} disabled={!email.trim()}>
          Add
        </Button>
      </form>
      {unsent && <ShareLink {...unsent} />}
      <ul className="divide-y divide-line/40">
        {workspace.members.map((member) => (
          <li key={member.id} className="flex items-center justify-between py-2.5 text-sm">
            <span className="min-w-0">
              <b className="block truncate font-semibold">{member.name}</b>
              <span className="block truncate text-xs text-neutral-600">{member.email}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <RoleSelect
                label={`Role of ${member.email}`}
                value={member.role}
                onChange={(next) => change.mutate({ id: member.id, role: next })}
              />
              <IconButton label={`Remove ${member.email}`} onClick={() => remove.mutate(member.id)}>
                <X size={15} />
              </IconButton>
            </span>
          </li>
        ))}
        {workspace.invites.map((invite) => (
          <li key={invite.id} className="flex items-center justify-between gap-2 py-2.5 text-sm">
            <span className="min-w-0">
              <b className="block truncate font-semibold">{invite.email}</b>
              <span className="block truncate text-xs text-neutral-600">
                Has not joined yet. The invite ends on{' '}
                {new Date(invite.expiresAt).toLocaleDateString()}.
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <Badge>{ROLE_LABELS[invite.role]}</Badge>
              <IconButton
                label={`Cancel the invite of ${invite.email}`}
                onClick={() => cancel.mutate(invite.id)}
              >
                <X size={15} />
              </IconButton>
            </span>
          </li>
        ))}
        {!workspace.members.length && !workspace.invites.length && (
          <li className="py-6 text-center text-sm text-neutral-600">
            Only you use this workspace.
          </li>
        )}
      </ul>
    </Modal>
  );
}

export function Workspaces() {
  const query = useApi<{ activeId: string; items: Workspace[] }>('/workspaces');
  const [search, setSearch] = useState('');
  const [naming, setNaming] = useState<{ workspace?: Workspace } | null>(null);
  const [managing, setManaging] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Workspace | null>(null);
  const leave = useAction(
    ({ workspace, me }: { workspace: string; me: string }) =>
      send('DELETE', `/workspaces/${workspace}/members/${me}`),
    { success: 'You left the workspace.' },
  );
  const account = useApi<{ id: string }>('/account');
  return (
    <Load query={query}>
      {({ activeId, items }) => {
        const managed = items.find((item) => item.id === managing);
        return (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">
                {items.length} {items.length === 1 ? 'Workspace' : 'Workspaces'}
              </span>
              <SearchInput className="sm:ml-auto" value={search} onChange={setSearch} />
              <Button onClick={() => setNaming({})}>
                <Plus size={15} aria-hidden /> Add New Workspace
              </Button>
            </div>
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-xl text-left text-sm">
                <thead className="border-b border-line/70 text-xs text-neutral-600">
                  <tr>
                    {['Workspace Name', 'Users', 'Role', 'Created'].map((header) => (
                      <th key={header} className="py-3 pr-4 first:pl-2">
                        {header}
                      </th>
                    ))}
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items
                    .filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()))
                    .map((item) => (
                      <tr key={item.id} className="border-b border-line/40">
                        <td className="py-4 pr-4 pl-2">
                          <span className="flex items-center gap-2 font-semibold">
                            {item.name}
                            {item.id === activeId && <Badge tone="primary">Active</Badge>}
                          </span>
                        </td>
                        <td className="pr-4 tabular-nums">{item.members.length + 1}</td>
                        <td className="pr-4">{ROLE_LABELS[item.role]}</td>
                        <td className="pr-4">{ago(item.createdAt)}</td>
                        <td>
                          {!item.personal && (
                            <Menu
                              trigger={
                                <IconButton label={`Actions for ${item.name}`}>
                                  <Ellipsis size={16} />
                                </IconButton>
                              }
                              items={[
                                ...(item.owned
                                  ? [
                                      {
                                        label: 'Rename',
                                        onSelect: () => setNaming({ workspace: item }),
                                      },
                                    ]
                                  : []),
                                ...(item.role === 'OWNER' || item.role === 'ADMIN'
                                  ? [
                                      {
                                        label: 'Manage Members',
                                        onSelect: () => setManaging(item.id),
                                      },
                                    ]
                                  : []),
                                ...(item.owned
                                  ? [
                                      {
                                        label: 'Delete Workspace',
                                        danger: true,
                                        onSelect: () => setDeleting(item),
                                      },
                                    ]
                                  : []),
                                ...(!item.owned && account.data
                                  ? [
                                      {
                                        label: 'Leave Workspace',
                                        danger: true,
                                        onSelect: () =>
                                          leave.mutate({
                                            workspace: item.id,
                                            me: account.data!.id,
                                          }),
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-xs text-neutral-600">
              Your first workspace is personal. To work with other people, add a new one.
            </p>
            {naming && <NameForm {...naming} onClose={() => setNaming(null)} />}
            {deleting && (
              <DeleteWorkspace
                workspace={deleting}
                active={deleting.id === activeId}
                onClose={() => setDeleting(null)}
              />
            )}
            {managed && <Members workspace={managed} onClose={() => setManaging(null)} />}
          </>
        );
      }}
    </Load>
  );
}
