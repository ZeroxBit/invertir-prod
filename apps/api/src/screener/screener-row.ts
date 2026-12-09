import { supportsIntraday } from '@invertir/market-data';
import { isFinancialSic, type MarketDataKind, type ScreenerRow } from '@invertir/shared';

import { buildRatios } from '../fundamentals/ratios';
import type { QuoteSnapshot, StatementDbRow } from '../fundamentals/fundamentals.types';
import { toStatementRow } from '../fundamentals/mappers';
import { distanceFromHigh, isAbove, technicalMetrics } from './screener-metrics';
import type { Range52w, UniverseRecord } from './screener.types';

/** Estados financieros de una acción, del más reciente al más antiguo. */
export interface StatementSet {
  annual: StatementDbRow[];
  quarter: StatementDbRow[];
}

/** Todo lo que hace falta para calcular la fila de un valor. */
export interface ScreenerRowInput {
  record: UniverseRecord;
  /** Cierres diarios en orden cronológico ascendente (hasta 300, con la vela de hoy provisional). */
  closes: readonly number[];
  /** Máximo y mínimo de 52 semanas, o `undefined` si no hay velas en el periodo. */
  range52w: Range52w | undefined;
  /** Estados financieros (solo las acciones los tienen). */
  statements: StatementSet | undefined;
  /** Origen de las cotizaciones guardadas (`null` cuenta como reales). */
  marketDataKind: MarketDataKind | null;
}

/** Un número finito, o `null`. */
function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * P/E y rendimiento por dividendo (en PORCENTAJE) de una acción, con las mismas funciones que la
 * pestaña Ratios (`buildRatios`, con 3 años y 8 trimestres). Sin estados financieros no hay ratios
 * (como en la pestaña, que entonces no los muestra): los dos son `null`.
 */
export function valuationRatios(
  record: UniverseRecord,
  statements: StatementSet | undefined,
  marketDataKind: MarketDataKind | null,
): { pe: number | null; dividendYield: number | null } {
  if (statements === undefined || statements.annual.length + statements.quarter.length === 0) {
    return { pe: null, dividendYield: null };
  }
  const quote: QuoteSnapshot | null =
    record.price !== null && record.quotedAt !== null
      ? { price: record.price, quotedAt: record.quotedAt }
      : null;
  const ratios = buildRatios({
    annual: statements.annual.map(toStatementRow),
    quarter: statements.quarter.map(toStatementRow),
    quote,
    profile: record.hasProfile
      ? {
          marketCap: record.marketCap,
          sharesOutstanding: record.sharesOutstanding,
          beta: record.beta,
        }
      : null,
    profileFetchedAt: record.profileFetchedAt,
    marketDataKind,
    isFinancial: isFinancialSic(record.sicCode),
  });
  const dividendYield = finite(ratios.dividendYield);
  return {
    pe: finite(ratios.pe),
    dividendYield: dividendYield === null ? null : dividendYield * 100,
  };
}

/**
 * La fila del filtro de un valor, SIN marcar `mine` (`false`) ni `stale` (`false`): los dos
 * dependen de la petición y del conjunto, y se ponen después.
 */
export function buildScreenerRow(input: ScreenerRowInput): ScreenerRow {
  const { record, closes, range52w, statements, marketDataKind } = input;
  const technical = technicalMetrics(closes);
  const price = finite(record.price);
  const { pe, dividendYield } = valuationRatios(record, statements, marketDataKind);

  return {
    symbol: record.symbol,
    name: record.name,
    type: record.type,
    exchange: record.exchange,
    currency: record.currency,
    price,
    changePercent: finite(record.changePercent),
    volume: finite(record.volume),
    quotedAt: record.quotedAt === null ? null : record.quotedAt.toISOString(),
    stale: false,
    // El mismo criterio que la ficha (`intraday: false`): los ETF UCITS de Londres y Xetra, solo con cierre diario.
    dailyOnly: !supportsIntraday(record.symbol),
    marketCap: finite(record.marketCap),
    pe,
    dividendYield,
    industry: record.industry,
    rsi: technical.rsi,
    sma50: technical.sma50,
    sma200: technical.sma200,
    aboveSma50: isAbove(price, technical.sma50),
    aboveSma200: isAbove(price, technical.sma200),
    high52w: range52w?.high ?? null,
    low52w: range52w?.low ?? null,
    distanceFromHigh: distanceFromHigh(price, range52w?.high ?? null),
    perf1m: technical.perf1m,
    perf3m: technical.perf3m,
    perf1y: technical.perf1y,
    sparkline: technical.sparkline,
    mine: false,
  };
}
