import { ListScreen } from '@/components/leads/ListScreen';

export default async function LeadListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ListScreen key={id} id={id} />;
}
