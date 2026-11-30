import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'Acciones' };

export default function AccionesPage() {
  return (
    <ComingSoon
      title="Acciones"
      description="Cotizaciones y fichas de acciones de EE.UU.: precio, gráfico, finanzas y análisis."
    />
  );
}
