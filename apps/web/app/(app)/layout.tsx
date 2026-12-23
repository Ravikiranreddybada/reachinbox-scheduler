import { AppProvider } from '@/components/AppProvider';
import { Shell } from '@/components/shell/Shell';

export default function SignedInLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <Shell>{children}</Shell>
    </AppProvider>
  );
}
