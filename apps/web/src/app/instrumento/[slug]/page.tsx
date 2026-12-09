import { slugToSymbol } from '@invertir/shared';
import { Suspense } from 'react';
import Link from 'next/link';
import { NextEarningsRow } from '@/components/calendar/next-earnings-row';
import { PriceChart } from '@/components/chart';
import { FundamentalSummaryRows } from '@/components/fundamentals/summary-rows';
import { KeyStats } from '@/components/instrument/key-stats';
import { InstrumentNewsBlock, requestSummaryNews } from '@/components/news/news-blocks';
import { Card } from '@/components/ui';
import { instrumentHref } from '@/lib/links';
import { loadInstrument } from './instrument';

/** Alto del gráfico compacto del resumen, en píxeles. */
const SUMMARY_CHART_HEIGHT = 360;

/**
 * Pestaña "Resumen" de la ficha (`/instrumento/<slug>`): el gráfico compacto, los datos clave y las
 * noticias recientes. En el móvil van en una columna y en ese orden (el del DOM). Desde `xl` los
 * datos clave ocupan la columna derecha entera y las noticias van en la izquierda, bajo el gráfico:
 * ocupan el hueco que dejaba el gráfico junto a unos datos clave más altos.
 */
export default async function ResumenPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  // Las noticias se piden a la vez que el instrumento: no esperan ni retrasan al resto.
  const symbol = slugToSymbol(slug);
  const newsRequest = symbol ? requestSummaryNews(symbol) : null;
  const instrument = await loadInstrument(slug);

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_26rem] xl:grid-rows-[auto_1fr] xl:items-start">
      <section
        aria-label="Gráfico de precios"
        className="min-w-0 space-y-2 xl:col-start-1 xl:row-start-1"
      >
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
      <div className="min-w-0 xl:col-start-2 xl:row-span-2 xl:row-start-1">
        <KeyStats
          instrument={instrument}
          extraRows={
            // Los fundamentales y la próxima presentación de resultados llegan en streaming: no
            // retrasan el gráfico ni el resto de los datos, y si fallan no pintan nada.
            <>
              <Suspense fallback={null}>
                <FundamentalSummaryRows symbol={instrument.symbol} type={instrument.type} />
              </Suspense>
              <Suspense fallback={null}>
                <NextEarningsRow symbol={instrument.symbol} type={instrument.type} />
              </Suspense>
            </>
          }
        />
      </div>
      {newsRequest && (
        // En streaming, como los fundamentales: no retrasa el gráfico. Sin noticias no pinta nada.
        <Suspense fallback={null}>
          <InstrumentNewsBlock
            symbol={instrument.symbol}
            request={newsRequest}
            className="min-w-0 xl:col-start-1 xl:row-start-2"
          />
        </Suspense>
      )}
    </div>
  );
}
