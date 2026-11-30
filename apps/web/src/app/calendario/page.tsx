import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'Calendario' };

export default function CalendarioPage() {
  return (
    <ComingSoon
      title="Calendario"
      description="Calendario económico y de resultados, dividendos y splits."
    />
  );
}
