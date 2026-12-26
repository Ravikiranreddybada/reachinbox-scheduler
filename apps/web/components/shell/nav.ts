import type { IconType } from 'react-icons';
import {
  MdAssignmentTurnedIn,
  MdAutoAwesome,
  MdBarChart,
  MdHourglassTop,
  MdInbox,
  MdLanguage,
  MdMail,
  MdNotifications,
  MdOutlineScheduleSend,
  MdPersonSearch,
  MdRocketLaunch,
  MdSend,
  MdSettings,
  MdSmartToy,
  MdTerminal,
  MdViewList,
  MdViewKanban,
} from 'react-icons/md';

export interface NavItem {
  href: string;
  label: string;
  Icon: IconType;
  /** Other paths that belong to this item. */
  also?: string[];
  tabBar?: boolean;
}

export const MAIN_NAV: NavItem[] = [
  { href: '/home', label: 'Home', Icon: MdRocketLaunch },
  { href: '/ai', label: 'AI Assistant', Icon: MdSmartToy },
  { href: '/lead-finder', label: 'Lead Finder', Icon: MdPersonSearch },
  { href: '/email-accounts', label: 'Email Accounts', Icon: MdMail, tabBar: true },
  { href: '/campaigns', label: 'Campaigns', Icon: MdSend, also: ['/campaign/'], tabBar: true },
  {
    href: '/scheduled',
    label: 'Quick Send',
    Icon: MdOutlineScheduleSend,
    also: ['/sent', '/compose', '/email/'],
  },
  { href: '/queue', label: 'Send Queue', Icon: MdHourglassTop },
  { href: '/lead-list', label: 'Lead Lists', Icon: MdViewList },
  { href: '/ai-columns', label: 'AI Columns', Icon: MdAutoAwesome },
  { href: '/onebox', label: 'Onebox', Icon: MdInbox, tabBar: true },
  { href: '/pipeline', label: 'Pipeline', Icon: MdViewKanban },
  { href: '/command', label: 'Command Centre', Icon: MdTerminal },
  { href: '/analytics', label: 'Analytics', Icon: MdBarChart, tabBar: true },
  { href: '/website-visitor', label: 'Website Visitors', Icon: MdLanguage },
  { href: '/inbox-placement', label: 'Inbox Placement', Icon: MdAssignmentTurnedIn },
];
export const FOOT_NAV: NavItem[] = [
  { href: '/notifications', label: 'Notifications', Icon: MdNotifications, tabBar: true },
  {
    href: '/settings/account',
    label: 'Settings',
    Icon: MdSettings,
    also: ['/settings'],
    tabBar: true,
  },
];

export const isActive = (item: NavItem, path: string) =>
  path === item.href ||
  path.startsWith(`${item.href}/`) ||
  Boolean(item.also?.some((prefix) => path.startsWith(prefix)));
