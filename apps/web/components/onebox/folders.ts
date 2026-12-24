import {
  Archive,
  BellRing,
  Bot,
  CheckCheck,
  Clock,
  FilePen,
  Hourglass,
  Inbox,
  type LucideIcon,
  MailOpen,
  Send,
} from 'lucide-react';

export type Folder =
  | 'inbox'
  | 'unread'
  | 'awaiting'
  | 'done'
  | 'automated'
  | 'drafts'
  | 'sent'
  | 'archive'
  | 'scheduled'
  | 'reminders';

export interface FolderInfo {
  id: Folder;
  label: string;
  Icon: LucideIcon;
  /** Pressed with Command or Control. */
  key: string;
}
export const FOLDERS: FolderInfo[] = [
  { id: 'inbox', label: 'Inbox', Icon: Inbox, key: 'i' },
  { id: 'unread', label: 'Unread', Icon: MailOpen, key: 'u' },
  { id: 'awaiting', label: 'Awaiting Replies', Icon: Hourglass, key: 'shift+h' },
  { id: 'done', label: 'Done', Icon: CheckCheck, key: 'shift+e' },
  { id: 'automated', label: 'Automatic Replies', Icon: Bot, key: 'o' },
  { id: 'drafts', label: 'Drafts', Icon: FilePen, key: 'shift+d' },
  { id: 'sent', label: 'Sent', Icon: Send, key: 'shift+s' },
  { id: 'archive', label: 'Archive', Icon: Archive, key: 'shift+y' },
];
export const VIEWS: FolderInfo[] = [
  { id: 'scheduled', label: 'Scheduled replies', Icon: Clock, key: 'shift+l' },
  { id: 'reminders', label: 'Reminders set', Icon: BellRing, key: 'shift+m' },
];

const TAG_COLORS: Record<string, string> = {
  interested: 'text-success-600',
  'not interested': 'text-error-600',
  'wrong person': 'text-error-600',
  'out of office': 'text-neutral-500',
  lead: 'text-neutral-500',
};
export const tagColor = (tag: string): string =>
  TAG_COLORS[tag.toLowerCase()] ?? 'text-warning-600';
