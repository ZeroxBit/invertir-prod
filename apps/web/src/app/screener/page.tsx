import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'Screener' };

export default function ScreenerPage() {
  return (
    <ComingSoon
      title="Screener"
      description="Filtra las acciones de EE.UU. por capitalización, valoración, sector, rendimiento y más."
    />
  );
}
