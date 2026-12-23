import { Suspense } from 'react';
import { Integrations } from '@/components/settings/Integrations';

export default function IntegrationSettingsPage() {
  return (
    <Suspense>
      <Integrations />
    </Suspense>
  );
}
