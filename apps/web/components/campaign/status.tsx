import type { Campaign, CampaignStatus } from '@/lib/models';
import { Badge, type Tone } from '../ui/primitives';

const STATUS: Record<CampaignStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  ACTIVE: { label: 'Active', tone: 'success' },
  PAUSED: { label: 'Paused', tone: 'warning' },
  COMPLETED: { label: 'Completed', tone: 'primary' },
};
export const StatusBadge = ({ status }: { status: CampaignStatus }) => (
  <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
);

export const percent = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 1000) / 10}%` : '0%';

/** Share of planned emails that are finished, in percent. */
export function progressOf({ progress, status }: Campaign): number {
  // Replies cancel later steps, so a completed campaign that sent something is fully done.
  if (status === 'COMPLETED' && progress.SENT + progress.FAILED > 0) return 100;
  const total = Object.values(progress).reduce((sum, count) => sum + count, 0);
  return total ? Math.round(((progress.SENT + progress.FAILED) / total) * 100) : 0;
}
