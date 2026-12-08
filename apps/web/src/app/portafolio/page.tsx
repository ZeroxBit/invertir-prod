import type { Metadata } from 'next';
import { PortfolioView } from '@/components/portfolio/portfolio-view';
import { parsePortfolioCurrency, PORTFOLIO_CURRENCY_PARAM } from '@/lib/portfolio/currency';

export const metadata: Metadata = {
  title: 'Portafolio',
  description:
    'Tus posiciones, ganancias y operaciones: valor total, ganancia del día y distribución, en dólares o pesos.',
};

type PortafolioPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Página del portafolio (`/portafolio`). La divisa de los totales viaja en la URL
 * (`?moneda=MXN`); si no viene, la vista usa la que se recordó en el navegador.
 */
export default async function PortafolioPage({ searchParams }: PortafolioPageProps) {
  const raw = (await searchParams)[PORTFOLIO_CURRENCY_PARAM];
  const initialCurrency = parsePortfolioCurrency(Array.isArray(raw) ? raw[0] : raw);
  return <PortfolioView initialCurrency={initialCurrency} />;
}
