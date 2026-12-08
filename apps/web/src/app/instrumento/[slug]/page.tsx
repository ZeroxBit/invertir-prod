import { Suspense } from 'react';
import Link from 'next/link';
import { PriceChart } from '@/components/chart';
import { FundamentalSummaryRows } from '@/components/fundamentals/summary-rows';
import { KeyStats } from '@/components/instrument/key-stats';
import { Card } from '@/components/ui';
import { instrumentHref } from '@/lib/links';
import { loadInstrument } from './instrument';

/** Alto del gráfico compacto del resumen, en píxeles. */
const SUMMARY_CHART_HEIGHT = 360;

/**
 * Pestaña "Resumen" de la ficha (`/instrumento/<slug>`): el gráfico compacto y los datos clave. En
 * pantallas anchas van uno al lado del otro; en el móvil, en una columna.
 */
export default async function ResumenPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const instrument = await loadInstrument(slug);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
      <section aria-label="Gráfico de precios" className="min-w-0 space-y-2">
        <Card padding="sm" className="sm:p-4">
          <PriceChart
            symbol={instrument.symbol}
            intraday={instrument.intraday}
            tracked={instrument.tracked}
            currency={instrument.currency}
            type={instrument.type}
            height={SUMMARY_CHART_HEIGHT}
            compact
          />
        </Card>
        <p className="text-right text-sm">
          <Link
            href={instrumentHref(instrument.symbol, 'grafico')}
            className="font-medium text-accent hover:underline"
          >
            Ver el gráfico completo
          </Link>
        </p>
      </section>
      <KeyStats
        instrument={instrument}
        extraRows={
          // Los fundamentales llegan en streaming: no retrasan el gráfico ni el resto de los datos.
          <Suspense fallback={null}>
            <FundamentalSummaryRows symbol={instrument.symbol} type={instrument.type} />
          </Suspense>
        }
      />
    </div>
  );
}
