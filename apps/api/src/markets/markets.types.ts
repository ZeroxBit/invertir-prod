import type { InstrumentSummary } from '@invertir/shared';

import type { QuoteRecord } from '../instruments/instruments.types';

/** Un instrumento seguido de la portada, con su cotización (si la hay) y sus últimos cierres. */
export interface OverviewRow {
  instrument: InstrumentSummary;
  /** Última cotización, o `null` si todavía no hay ninguna. */
  quote: QuoteRecord | null;
  /** Últimos cierres diarios, de antiguo a reciente (puede estar vacío). */
  closes: number[];
}

/** Fila de la consulta de la portada tal como la devuelve PostgreSQL (cotización "aplanada"). */
export interface OverviewSqlRow {
  symbol: string;
  name: string;
  exchange: string;
  type: InstrumentSummary['type'];
  currency: string;
  micCode: string | null;
  /** Los siete campos de la cotización son `null` si no hay fila en `quotes_latest`. */
  price: number | null;
  change: number | null;
  changePercent: number | null;
  volume: number | null;
  previousClose: number | null;
  dayHigh: number | null;
  dayLow: number | null;
  quotedAt: Date | null;
  closes: number[] | null;
}
