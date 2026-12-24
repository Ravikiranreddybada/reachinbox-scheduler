import { Suspense } from 'react';
import { AccountsScreen } from '@/components/accounts/AccountsScreen';

export default function EmailAccountsPage() {
  return (
    <Suspense>
      <AccountsScreen />
    </Suspense>
  );
}
