import type { Metadata } from 'next';
import { ComingSoon } from '@/components/coming-soon';

export const metadata: Metadata = { title: 'Noticias' };

export default function NoticiasPage() {
  return (
    <ComingSoon title="Noticias" description="Titulares del mercado, siempre con su fuente." />
  );
}
