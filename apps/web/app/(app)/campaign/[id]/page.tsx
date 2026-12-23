'use client';
import { useParams } from 'next/navigation';
import { Builder } from '@/components/campaign/Builder';
import { Page } from '@/components/shell/Page';
import { ErrorState, SkeletonRows } from '@/components/ui/feedback';
import type { CampaignDetail } from '@/lib/models';
import { useApi } from '@/lib/query';

export default function CampaignPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, refetch } = useApi<CampaignDetail>(`/campaigns/${id}`);
  // The query keeps old data while it loads, so check that it is this campaign.
  if (data?.id === id) return <Builder key={id} campaign={data} />;
  return (
    <Page title="Campaign">
      {error ? <ErrorState error={error} retry={() => void refetch()} /> : <SkeletonRows />}
    </Page>
  );
}
