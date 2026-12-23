import type { IconType } from 'react-icons';
import {
  MdBarChart,
  MdFactCheck,
  MdGroups,
  MdOutlineScheduleSend,
  MdTune,
  MdViewCarousel,
} from 'react-icons/md';

export type StepId = 'overview' | 'leads' | 'sequences' | 'schedule' | 'options' | 'review';

export interface BuilderStep {
  id: StepId;
  label: string;
  title: string;
  text: string;
  Icon: IconType;
}

export const OVERVIEW: BuilderStep = {
  id: 'overview',
  label: 'Overview',
  title: 'Results',
  text: 'What this campaign did until now.',
  Icon: MdBarChart,
};

export const BUILDER_STEPS: BuilderStep[] = [
  {
    id: 'leads',
    label: 'Leads',
    title: 'Add your leads',
    text: 'The people who get this campaign. One address is added one time only.',
    Icon: MdGroups,
  },
  {
    id: 'sequences',
    label: 'Sequences',
    title: 'Create New Sequence',
    text: 'Write the emails, and the waiting days between them.',
    Icon: MdViewCarousel,
  },
  {
    id: 'schedule',
    label: 'Schedule',
    title: 'Schedule your campaign',
    text: 'Choose when emails may go out.',
    Icon: MdOutlineScheduleSend,
  },
  {
    id: 'options',
    label: 'Options',
    title: 'Customize Campaign Preferences',
    text: 'Choose accounts, limits, tracking and other settings.',
    Icon: MdTune,
  },
  {
    id: 'review',
    label: 'Review',
    title: 'Last look before we send',
    text: 'Check everything one more time.',
    Icon: MdFactCheck,
  },
];
