import {
  CANDLES_MAX_LIMIT,
  slugToSymbol,
  type Candle,
  type InstrumentDetail,
} from '@invertir/shared';
import type { Metadata } from 'next';
import { hasVolume } from '@/components/chart/lib/volume';
import { DownloadCsvButton } from '@/components/instrument/download-csv-button';
import { HistoryFilters } from '@/components/instrument/history-filters';
import { HistorySummary } from '@/components/instrument/history-summary';
import { HistoryTable } from '@/components/instrument/history-table';
import { MIN_DATE, toIsoDate } from '@/components/instrument/lib/dates';
import { buildHistoryCsv, csvFileName } from '@/components/instrument/lib/csv';
import { buildHistoryRows, paginate, summarizePeriod } from '@/components/instrument/lib/history';
import {
  HISTORY_INTERVAL_LABELS,
  PAGE_SIZE,
  historyHref,
  parseHistoryParams,
  type RawSearchParams,
} from '@/components/instrument/lib/history-params';
import { PaginationNav } from '@/components/instrument/pagination-nav';
import { RetryButton } from '@/components/markets/auto-refresh';
import { Card } from '@/components/ui';
import { getCandles, isApiError } from '@/lib/api';
import { loadInstrument } from '../instrument';

type HistoricosPageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
};

export async function generateMetadata({
  params,
}: Pick<HistoricosPageProps, 'params'>): Promise<Metadata> {
  const { slug } = await params;
  const symbol = slugToSymbol(slug);
  return { title: symbol ? `Datos históricos de ${symbol}` : 'Datos históricos' };
}

function EmptyState({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="py-10 text-center">
      <p className="font-medium">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{children}</p>
    </Card>
  );
}

/** Texto de la divisa para la nota sobre la tabla (las divisas son tasas: no llevan moneda). */
function currencyNote(instrument: InstrumentDetail): string {
  if (instrument.type === 'forex') return 'Tipos de cambio.';
  return `Precios en ${instrument.currency === 'GBX' ? 'GBX (peniques de libra)' : instrument.currency}.`;
}

/**
 * Pestaña "Históricos" de la ficha (`/instrumento/<slug>/historicos`): tabla de velas diarias,
 * semanales o mensuales con filtros de periodo, resumen, paginación y descarga en CSV. Todo el
 * estado (`interval`, `from`, `to`, `page`) viaja en la URL, así que se puede compartir.
 */
export default async function HistoricosPage({ params, searchParams }: HistoricosPageProps) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const instrument = await loadInstrument(slug);
  const { symbol, type } = instrument;

  const today = toIsoDate(new Date());
  const parsed = parseHistoryParams(raw, today);
  const { interval, from, to } = parsed;

  const heading = (
    <div>
      <h2 className="text-xl font-semibold tracking-tight">Datos históricos</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {currencyNote(instrument)} Las fechas son las de la sesión (UTC).
      </p>
    </div>
  );

  if (!instrument.tracked) {
    return (
      <div className="space-y-6">
        {heading}
        <EmptyState title="No hay datos históricos de este instrumento">
          No está en seguimiento, así que no tiene velas guardadas.
        </EmptyState>
      </div>
    );
  }

  let candles: Candle[];
  try {
    const response = await getCandles(
      symbol,
      { interval, from, to: `${to}T23:59:59Z`, limit: CANDLES_MAX_LIMIT },
      { cache: 'no-store' },
    );
    candles = response.candles;
  } catch (error) {
    // Una API caída no debe romper la ficha: se explica y se deja reintentar. Cualquier otro
    // error es un fallo de programación y debe llegar al límite de errores de Next.
    if (!isApiError(error)) throw error;
    return (
      <div className="space-y-6">
        {heading}
        <Card role="alert" className="flex flex-col items-start gap-3 py-8 sm:items-center">
          <p className="font-medium">No se pudieron cargar los datos históricos</p>
          <p className="max-w-xl text-sm text-muted-foreground sm:text-center">
            No pudimos obtener las velas en este momento. Puedes volver a intentarlo.
          </p>
          <RetryButton />
        </Card>
      </div>
    );
  }

  const rows = buildHistoryRows(candles);
  const summary = summarizePeriod(candles);
  const showVolume = hasVolume(candles);
  // La tabla va de la vela más reciente a la más antigua; el CSV, al revés (orden de análisis).
  const page = paginate([...rows].reverse(), parsed.page, PAGE_SIZE);
  const firstCandle = candles[0];
  const csvFrom =
    from === MIN_DATE && firstCandle ? toIsoDate(new Date(firstCandle.time * 1000)) : from;
  const intervalLabel = HISTORY_INTERVAL_LABELS[interval];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {heading}
        {rows.length > 0 && (
          <DownloadCsvButton
            content={buildHistoryCsv(rows, { includeVolume: showVolume })}
            fileName={csvFileName(symbol, interval, csvFrom, to)}
          />
        )}
      </div>

      <HistoryFilters symbol={symbol} params={parsed} today={today} />

      {parsed.invalid && (
        <p role="status" className="text-sm text-warning">
          Algunos parámetros de la dirección no eran válidos y se usaron los valores por defecto.
        </p>
      )}

      {summary === null ? (
        <EmptyState title="No hay datos en este periodo">
          Prueba con otro intervalo o con un periodo más amplio.
        </EmptyState>
      ) : (
        <>
          <HistorySummary
            summary={summary}
            symbol={symbol}
            currency={instrument.currency}
            type={type}
          />
          {candles.length >= CANDLES_MAX_LIMIT && (
            <p className="text-sm text-muted-foreground">
              El periodo tiene más de {CANDLES_MAX_LIMIT} velas: se muestran las últimas{' '}
              {CANDLES_MAX_LIMIT}.
            </p>
          )}
          <HistoryTable
            rows={page.items}
            symbol={symbol}
            type={type}
            caption={`Datos históricos de ${symbol} (${intervalLabel.toLowerCase()}), del ${from} al ${to}`}
            showVolume={showVolume}
          />
          <PaginationNav
            page={page}
            noun={interval === '1d' ? 'sesiones' : interval === '1w' ? 'semanas' : 'meses'}
            hrefFor={(number) => historyHref(symbol, { ...parsed, page: number })}
          />
        </>
      )}
    </div>
  );
}
