import { Suspense } from 'react';
import { OneboxScreen } from '@/components/onebox/OneboxScreen';
import { SkeletonRows } from '@/components/ui/feedback';

export default function OneboxPage() {
  return (
    <Suspense fallback={<SkeletonRows />}>
      <OneboxScreen />
    </Suspense>
  );
}
