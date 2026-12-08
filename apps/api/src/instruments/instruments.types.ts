import type { InstrumentType } from '@invertir/shared';
import type { Prisma } from '@prisma/client';

import type { CandlePlan } from './candle-plan';

/** Campos del instrumento (y su última cotización) que lee la API. */
export const INSTRUMENT_SELECT = {
  id: true,
  symbol: true,
  name: true,
  exchange: true,
  micCode: true,
  type: true,
  currency: true,
  country: true,
  sector: true,
  industry: true,
  isin: true,
  isTracked: true,
  quoteLatest: {
    select: {
      price: true,
      change: true,
      changePercent: true,
      volume: true,
      previousClose: true,
      dayHigh: true,
      dayLow: true,
      quotedAt: true,
    },
  },
} as const satisfies Prisma.InstrumentSelect;

/** Campos de un instrumento para su resumen (`InstrumentSummary`) y para identificarlo. */
export const INSTRUMENT_SUMMARY_SELECT = {
  id: true,
  symbol: true,
  name: true,
  exchange: true,
  micCode: true,
  type: true,
  currency: true,
} as const satisfies Prisma.InstrumentSelect;

/** Instrumento de la BD con su última cotización (`quoteLatest` es `null` si no hay). */
export type InstrumentRecord = Prisma.InstrumentGetPayload<{ select: typeof INSTRUMENT_SELECT }>;

/** Fila de `quotes_latest`. */
export type QuoteRecord = NonNullable<InstrumentRecord['quoteLatest']>;

/** Fila de un resultado de `GET /instruments/search`. */
export interface SearchRow {
  symbol: string;
  name: string;
  exchange: string;
  type: InstrumentType;
  currency: string;
  micCode: string | null;
}

/** Resultado agregado de las velas diarias de un periodo (ver `findStats`). */
export interface StatsRow {
  /** Mayor `high` del periodo, o `null` si no hay velas. */
  high: number | null;
  /** Menor `low` del periodo, o `null` si no hay velas. */
  low: number | null;
  /** Número de velas del periodo. */
  sessions: number;
  /** Volumen medio de las últimas sesiones; `null` si todas tienen volumen 0 o no hay velas. */
  averageVolume: number | null;
}

/** Parámetros para leer velas. */
export interface FindCandlesParams {
  instrumentId: number;
  plan: CandlePlan;
  /** Solo velas que empiecen en este instante o después. */
  from?: Date;
  /** Solo velas que empiecen en este instante o antes. */
  to?: Date;
  /** Número máximo de velas: se devuelven las ÚLTIMAS `limit` del rango. */
  limit: number;
}
