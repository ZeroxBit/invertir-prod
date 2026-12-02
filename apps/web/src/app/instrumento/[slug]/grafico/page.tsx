import { slugToSymbol } from '@invertir/shared';
import type { Metadata } from 'next';
import { PriceChart } from '@/components/chart';
import { Card } from '@/components/ui';
import { loadInstrument } from '../instrument';

/** Alto del gráfico de la pestaña, en píxeles. */
const CHART_HEIGHT = 520;

type GraficoPageProps = {
  params: Promise<{ slug: string }>;
  /** `?comparar=MSFT,SPY`: los símbolos que se comparan con el de la ficha. */
  searchParams?: Promise<{ comparar?: string | string[] }>;
};

export async function generateMetadata({ params }: GraficoPageProps): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Gráfico de ${symbol}` : 'Gráfico' };
}

/**
 * Pestaña "Gráfico" de la ficha: `/instrumento/<slug>/grafico`. La cabecera y las pestañas son del
 * layout de la ficha.
 */
export default async function GraficoPage({ params, searchParams }: GraficoPageProps) {
  const { slug } = await params;
  const instrument = await loadInstrument(slug);
  const comparar = (await searchParams)?.comparar;
  // El valor con el que se pinta en el servidor: el cliente hidrata con él y luego lee la URL.
  const initialCompare = Array.isArray(comparar) ? comparar[0] : comparar;

  return (
    <Card padding="sm" className="sm:p-4">
      <PriceChart
        symbol={instrument.symbol}
        intraday={instrument.intraday}
        tracked={instrument.tracked}
        currency={instrument.currency}
        type={instrument.type}
        height={CHART_HEIGHT}
        initialCompare={initialCompare}
      />
    </Card>
  );
}
