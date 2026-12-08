import {
  STATEMENT_TITLES,
  slugToSymbol,
  supportsFundamentals,
  type PeriodType,
  type StatementType,
} from '@invertir/shared';
import type { Metadata } from 'next';
import { FundamentalsError } from '@/components/fundamentals/fundamentals-error';
import { FundamentalsGate } from '@/components/fundamentals/fundamentals-gate';
import { orNull, NO_STORE } from '@/components/fundamentals/lib/load';
import {
  PERIOD_LABELS,
  STATEMENT_LABELS,
  financeHref,
  parseFinanceParams,
  type RawSearchParams,
} from '@/components/fundamentals/lib/params';
import { buildStatementTable } from '@/components/fundamentals/lib/statements';
import { NotStockNotice } from '@/components/fundamentals/not-stock-notice';
import { RefreshingNote } from '@/components/fundamentals/refreshing-note';
import { SectionHeader } from '@/components/fundamentals/section-header';
import { SegmentedLinks } from '@/components/fundamentals/segmented-links';
import { StatementCharts } from '@/components/fundamentals/statement-charts';
import { DERIVED_NOTE, StatementTable } from '@/components/fundamentals/statement-table';
import { getFinancials, getFundamentals, getRatiosHistory, isApiError } from '@/lib/api';
import { loadInstrument } from '../instrument';

type FinanzasPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
};

export async function generateMetadata({
  params,
}: Pick<FinanzasPageProps, 'params'>): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Finanzas de ${symbol}` : 'Finanzas' };
}

const STATEMENTS = ['income', 'balance', 'cashflow'] as const satisfies readonly StatementType[];
const PERIODS = ['annual', 'quarter'] as const satisfies readonly PeriodType[];

/**
 * Pestaña "Finanzas" de la ficha (`/instrumento/<slug>/finanzas`): estado de resultados, balance o
 * flujo de efectivo, anual o trimestral, con gráficos y una tabla de partidas por periodo. El
 * estado y el periodo viajan en la URL (`?estado=balance&periodo=trimestral`). Solo las acciones.
 */
export default async function FinanzasPage({ params, searchParams }: FinanzasPageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const instrument = await loadInstrument(slug);
  if (!supportsFundamentals(instrument.type)) return <NotStockNotice />;

  const { symbol, currency } = instrument;
  const { statement, period, invalid } = parseFinanceParams(raw);

  let overview;
  let financials;
  let ratiosHistory;
  try {
    // El estado de la carga y los estados financieros se piden a la vez. Si el segundo falla (por
    // ejemplo, aún no hay datos) la puerta decide qué mostrar según el estado. Los márgenes del
    // gráfico del estado de resultados salen del histórico de ratios (los mismos que la pestaña
    // Ratios), no de la tabla: solo se piden en ese estado y, si fallan, no se dibuja el gráfico.
    [overview, financials, ratiosHistory] = await Promise.all([
      getFundamentals(symbol, NO_STORE),
      orNull(getFinancials(symbol, { period }, NO_STORE)),
      statement === 'income' ? orNull(getRatiosHistory(symbol, period, NO_STORE)) : null,
    ]);
  } catch (error) {
    if (!isApiError(error)) throw error;
    return <FundamentalsError />;
  }
  if (financials === null && overview.status === 'ready') return <FundamentalsError />;

  const rows = financials?.rows ?? [];
  const hasData = rows.length > 0;
  const data = buildStatementTable(rows, statement);
  const periodWord = period === 'annual' ? 'anual' : 'trimestral';
  const hasDerived = data.columns.some((column) => column.derived);

  return (
    <div className="space-y-6">
      <SectionHeader title="Finanzas">
        Resultados, balance y flujo de efectivo con las cifras oficiales de cada periodo.
      </SectionHeader>

      <FundamentalsGate
        status={overview.status}
        message={overview.message}
        hasData={hasData}
        emptyText="Todavía no hay estados financieros de este periodo."
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <SegmentedLinks
            label="Estado financiero"
            items={STATEMENTS.map((value) => ({
              label: STATEMENT_LABELS[value],
              href: financeHref(symbol, { statement: value, period }),
              active: value === statement,
            }))}
          />
          <SegmentedLinks
            label="Periodo"
            items={PERIODS.map((value) => ({
              label: PERIOD_LABELS[value],
              href: financeHref(symbol, { statement, period: value }),
              active: value === period,
            }))}
          />
        </div>

        {invalid && (
          <p role="status" className="text-sm text-warning">
            Algún parámetro de la dirección no era válido y se usó el valor por defecto.
          </p>
        )}

        <RefreshingNote status={overview.status} />

        <StatementCharts
          statement={statement}
          periodType={period}
          rows={rows}
          currency={currency}
          ratiosHistory={ratiosHistory?.points ?? null}
        />

        <section aria-labelledby="finanzas-tabla" className="space-y-2">
          <h3 id="finanzas-tabla" className="text-base font-semibold">
            {STATEMENT_TITLES[statement]} · {PERIOD_LABELS[period]}
          </h3>
          <p className="text-sm text-muted-foreground">
            En millones de {currency}, salvo los importes por acción, que van en {currency} con 2
            decimales. El periodo más reciente está a la izquierda.
          </p>
          <StatementTable
            data={data}
            caption={`${STATEMENT_TITLES[statement]} ${periodWord} de ${symbol}`}
          />
          <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            {data.hiddenCount > 0 && (
              <p>
                Se{' '}
                {data.hiddenCount === 1
                  ? 'oculta 1 partida'
                  : `ocultan ${data.hiddenCount} partidas`}{' '}
                sin datos en ningún periodo.
              </p>
            )}
            {hasDerived && (
              <p>
                * {DERIVED_NOTE}: los informes trimestrales de la SEC acumulan el año fiscal, así
                que el trimestre se obtiene restando (el cuarto, el año completo menos los tres
                primeros).
              </p>
            )}
            <p>
              Fuente: informes oficiales presentados a la SEC (formularios 10-K y 10-Q). El BPA y el
              dividendo por acción de los periodos antiguos no se ajustan por divisiones de acciones
              (splits).
            </p>
          </div>
        </section>
      </FundamentalsGate>
    </div>
  );
}
