import { slugToSymbol, supportsFundamentals, type PeriodType } from '@invertir/shared';
import type { Metadata } from 'next';
import { FundamentalsError } from '@/components/fundamentals/fundamentals-error';
import { FundamentalsGate } from '@/components/fundamentals/fundamentals-gate';
import { NO_STORE, orNull } from '@/components/fundamentals/lib/load';
import {
  PERIOD_LABELS,
  parsePeriod,
  ratiosHref,
  type RawSearchParams,
} from '@/components/fundamentals/lib/params';
import { NotStockNotice } from '@/components/fundamentals/not-stock-notice';
import { hasNoDividends } from '@/components/fundamentals/lib/statements';
import { RatioCards } from '@/components/fundamentals/ratio-cards';
import { RatioHistoryCharts } from '@/components/fundamentals/ratio-history-charts';
import { RefreshingNote } from '@/components/fundamentals/refreshing-note';
import { SectionHeader } from '@/components/fundamentals/section-header';
import { SegmentedLinks } from '@/components/fundamentals/segmented-links';
import { getFinancials, getFundamentals, getRatiosHistory, isApiError } from '@/lib/api';
import { loadInstrument } from '../instrument';

type RatiosPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
};

export async function generateMetadata({
  params,
}: Pick<RatiosPageProps, 'params'>): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Ratios de ${symbol}` : 'Ratios' };
}

const PERIODS = ['annual', 'quarter'] as const satisfies readonly PeriodType[];

/**
 * Pestaña "Ratios" de la ficha (`/instrumento/<slug>/ratios`): tarjetas por grupo (valoración,
 * rentabilidad, solidez, dividendo y crecimiento), el precio con el que se calcularon y la
 * evolución de márgenes, ROE, ROA y deuda. Solo las acciones.
 */
export default async function RatiosPage({ params, searchParams }: RatiosPageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const instrument = await loadInstrument(slug);
  if (!supportsFundamentals(instrument.type)) return <NotStockNotice />;

  const { symbol, currency } = instrument;
  const { period } = parsePeriod(raw.periodo);

  let overview;
  let history;
  let quarters;
  try {
    // Los 4 últimos trimestres sirven para decir "Sin dividendos en los últimos 12 meses".
    [overview, history, quarters] = await Promise.all([
      getFundamentals(symbol, NO_STORE),
      orNull(getRatiosHistory(symbol, period, NO_STORE)),
      orNull(getFinancials(symbol, { period: 'quarter', limit: 4 }, NO_STORE)),
    ]);
  } catch (error) {
    if (!isApiError(error)) throw error;
    return <FundamentalsError />;
  }

  const { ratios, profile } = overview;
  const points = history?.points ?? [];

  return (
    <div className="space-y-6">
      <SectionHeader title="Ratios">
        Cifras que resumen cuánto vale la empresa, qué gana y cuánto debe. Se calculan con los
        informes oficiales de la SEC y el último precio.
      </SectionHeader>

      <FundamentalsGate
        status={overview.status}
        message={overview.message}
        hasData={ratios !== null}
        emptyText="Todavía no se pueden calcular los ratios de esta empresa."
      >
        <RefreshingNote status={overview.status} />
        {ratios && (
          <RatioCards
            ratios={ratios}
            profile={profile}
            currency={currency}
            noDividends={hasNoDividends(quarters?.rows ?? [])}
          />
        )}

        {points.length > 0 && (
          <section aria-labelledby="ratios-evolucion" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h3 id="ratios-evolucion" className="text-base font-semibold">
                Evolución
              </h3>
              <SegmentedLinks
                label="Periodo de los gráficos"
                items={PERIODS.map((value) => ({
                  label: PERIOD_LABELS[value],
                  href: ratiosHref(symbol, value),
                  active: value === period,
                }))}
              />
            </div>
            <RatioHistoryCharts points={points} periodType={period} />
          </section>
        )}
      </FundamentalsGate>
    </div>
  );
}
