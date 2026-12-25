import {
  Archive,
  BadgeCheck,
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
import type { TagColor } from '@/lib/models';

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
  | 'reminders'
  | 'approvals';

export interface FolderInfo {
  id: Folder;
  label: string;
  Icon: LucideIcon;
  /** Pressed with Command or Control. */
  key: string;
}
export const FOLDERS: FolderInfo[] = [
  { id: 'inbox', label: 'Inbox', Icon: Inbox, key: 'i' },
  { id: 'approvals', label: 'Approvals', Icon: BadgeCheck, key: 'shift+a' },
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

/** Text colour classes for each tag colour a workspace can choose. */
export const COLOR_CLASS: Record<TagColor, string> = {
  grey: 'text-neutral-500',
  blue: 'text-primary-600',
  green: 'text-success-600',
  amber: 'text-warning-600',
  red: 'text-error-600',
  purple: 'text-violet-500',
  pink: 'text-pink-500',
  teal: 'text-teal-500',
};

/** Colours of the built-in tags, used until the workspace picks its own. */
const DEFAULT_COLORS: Record<string, TagColor> = {
  interested: 'green',
  'meeting booked': 'amber',
  'meeting completed': 'amber',
  'not interested': 'red',
  'wrong person': 'red',
  'out of office': 'grey',
  lead: 'grey',
};

export const tagColorName = (tag: string, chosen: Record<string, TagColor> = {}): TagColor =>
  chosen[tag] ?? DEFAULT_COLORS[tag.toLowerCase()] ?? 'amber';

export const tagColor = (tag: string, chosen: Record<string, TagColor> = {}): string =>
  COLOR_CLASS[tagColorName(tag, chosen)];
