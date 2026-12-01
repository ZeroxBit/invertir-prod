import { getIrishEtf } from '@invertir/market-data';
import type { Candle, Instrument, Quote } from '@invertir/shared';
import { Prisma } from '@prisma/client';

import { SQL_BATCH_SIZE } from '../constants';

/**
 * Constructores de SQL de los upserts masivos.
 *
 * Cada lote viaja como UN solo parámetro JSON que PostgreSQL abre con `jsonb_to_recordset`: así el
 * número de parámetros no depende del número de filas, los `null` no dan problemas de tipos y los
 * valores nunca se concatenan en el texto SQL. Los nombres de tabla salen de una lista cerrada.
 */

/** Parte una lista en lotes de como mucho `size` elementos (1000 por defecto). */
export function chunk<T>(items: readonly T[], size: number = SQL_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('size debe ser un entero positivo');
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

// ---------------------------------------------------------------------------
// Instrumentos
// ---------------------------------------------------------------------------

/** Fila de `instruments` tal como se envía a PostgreSQL. */
export interface InstrumentRow {
  symbol: string;
  name: string;
  exchange: string;
  mic_code: string | null;
  type: string;
  currency: string;
  country: string | null;
  sector: string | null;
  industry: string | null;
  isin: string | null;
  provider_symbol: string | null;
  is_tracked: boolean;
}

/**
 * Convierte el catálogo del proveedor en filas de `instruments`: quita los símbolos repetidos
 * (gana el primero), marca los seguidos y rellena `provider_symbol` de los ETF irlandeses con el
 * símbolo de Alpha Vantage de la lista curada.
 */
export function toInstrumentRows(
  instruments: readonly Instrument[],
  tracked: ReadonlySet<string>,
): InstrumentRow[] {
  const rows = new Map<string, InstrumentRow>();
  for (const instrument of instruments) {
    const symbol = instrument.symbol;
    if (rows.has(symbol)) continue;
    rows.set(symbol, {
      symbol,
      name: instrument.name.trim() || symbol,
      exchange: instrument.exchange.trim() || 'UNKNOWN',
      mic_code: instrument.micCode ?? null,
      type: instrument.type,
      currency: instrument.currency,
      country: instrument.country ?? null,
      sector: instrument.sector ?? null,
      industry: instrument.industry ?? null,
      isin: instrument.isin ?? null,
      provider_symbol: getIrishEtf(symbol)?.providerSymbol ?? null,
      is_tracked: tracked.has(symbol),
    });
  }
  return [...rows.values()];
}

/**
 * `INSERT ... ON CONFLICT (symbol) DO UPDATE` de un lote de instrumentos. Siempre reactiva el
 * instrumento (`is_active = true`) y toca `updated_at`, que es la marca de frescura del catálogo.
 * Los campos opcionales que el proveedor no trae no borran lo que ya hubiera (`COALESCE`).
 */
export function instrumentUpsertSql(rows: readonly InstrumentRow[]): Prisma.Sql {
  return Prisma.sql`
    INSERT INTO instruments (
      symbol, name, exchange, mic_code, type, currency, country, sector, industry, isin,
      provider_symbol, is_tracked, is_active
    )
    SELECT
      r.symbol, r.name, r.exchange, r.mic_code, r.type::instrument_type, r.currency, r.country,
      r.sector, r.industry, r.isin, r.provider_symbol, r.is_tracked, true
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
      symbol text, name text, exchange text, mic_code text, type text, currency text,
      country text, sector text, industry text, isin text, provider_symbol text,
      is_tracked boolean
    )
    ON CONFLICT (symbol) DO UPDATE SET
      name = EXCLUDED.name,
      exchange = EXCLUDED.exchange,
      mic_code = COALESCE(EXCLUDED.mic_code, instruments.mic_code),
      type = EXCLUDED.type,
      currency = EXCLUDED.currency,
      country = COALESCE(EXCLUDED.country, instruments.country),
      sector = COALESCE(EXCLUDED.sector, instruments.sector),
      industry = COALESCE(EXCLUDED.industry, instruments.industry),
      isin = COALESCE(EXCLUDED.isin, instruments.isin),
      provider_symbol = COALESCE(EXCLUDED.provider_symbol, instruments.provider_symbol),
      is_tracked = EXCLUDED.is_tracked,
      is_active = true,
      updated_at = now()
  `;
}

/**
 * Desactiva (nunca borra) los instrumentos activos cuyo símbolo no está en la lista. No toca
 * `updated_at`: esa columna marca cuándo se sincronizó el catálogo por última vez.
 */
export function deactivateMissingSql(keep: readonly string[]): Prisma.Sql {
  return Prisma.sql`
    UPDATE instruments AS i
    SET is_active = false
    WHERE i.is_active
      AND NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements_text(${JSON.stringify(keep)}::jsonb) AS k(symbol)
        WHERE k.symbol = i.symbol
      )
  `;
}

/**
 * Deja `is_tracked` igual a «el símbolo está en la lista» en todos los instrumentos, tocando solo
 * las filas que cambian y sin modificar `updated_at`. Cambian las filas donde `is_tracked` coincide
 * con «no está en la lista» (seguido pero ya no pedido, o pedido pero sin marcar): se invierte.
 */
export function trackedFlagsSql(tracked: readonly string[]): Prisma.Sql {
  const json = JSON.stringify(tracked);
  return Prisma.sql`
    UPDATE instruments AS i
    SET is_tracked = NOT i.is_tracked
    WHERE i.is_tracked = NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements_text(${json}::jsonb) AS t(symbol) WHERE t.symbol = i.symbol
    )
  `;
}

// ---------------------------------------------------------------------------
// Velas
// ---------------------------------------------------------------------------

/** Intervalos con tabla propia de velas. */
export type CandleInterval = '1m' | '1d';

/** Tablas de velas (lista cerrada: es lo único que se interpola en el texto SQL). */
export const CANDLE_TABLES: Readonly<Record<CandleInterval, string>> = {
  '1m': 'candles_1m',
  '1d': 'candles_1d',
};

/** Vela tal como se envía a PostgreSQL (`time` en segundos Unix). */
export interface CandleRow {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Convierte velas del proveedor en filas: descarta las que traen valores no numéricos y quita las
 * repetidas por `time` (gana la última), porque un `ON CONFLICT DO UPDATE` no admite la misma
 * clave dos veces en un lote.
 */
export function toCandleRows(candles: readonly Candle[]): { rows: CandleRow[]; dropped: number } {
  const byTime = new Map<number, CandleRow>();
  let dropped = 0;
  for (const candle of candles) {
    const { time, open, high, low, close } = candle;
    const volume = candle.volume ?? 0;
    if (![time, open, high, low, close, volume].every(Number.isFinite)) {
      dropped++;
      continue;
    }
    byTime.set(time, { time, open, high, low, close, volume });
  }
  return { rows: [...byTime.values()], dropped };
}

/** `INSERT ... ON CONFLICT (instrument_id, time) DO UPDATE` de un lote de velas de un instrumento. */
export function candleUpsertSql(
  interval: CandleInterval,
  instrumentId: number,
  rows: readonly CandleRow[],
): Prisma.Sql {
  return Prisma.sql`
    INSERT INTO ${Prisma.raw(CANDLE_TABLES[interval])} (instrument_id, time, open, high, low, close, volume)
    SELECT ${instrumentId}::int, to_timestamp(r.time), r.open, r.high, r.low, r.close, r.volume
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
      time double precision, open double precision, high double precision, low double precision,
      close double precision, volume double precision
    )
    ON CONFLICT (instrument_id, time) DO UPDATE SET
      open = EXCLUDED.open,
      high = EXCLUDED.high,
      low = EXCLUDED.low,
      close = EXCLUDED.close,
      volume = EXCLUDED.volume
  `;
}

// ---------------------------------------------------------------------------
// Cotizaciones
// ---------------------------------------------------------------------------

/** Fila de `quotes_latest` tal como se envía a PostgreSQL. */
export interface QuoteRow {
  instrument_id: number;
  price: number;
  change: number;
  change_percent: number;
  volume: number;
  previous_close: number;
  day_high: number;
  day_low: number;
  quoted_at: string;
}

/**
 * Convierte cotizaciones en filas de `quotes_latest`. Descarta las de símbolos sin instrumento y las
 * que traen valores no numéricos; si `updatedAt` no es una fecha válida usa `fallbackNow`.
 */
export function toQuoteRows(
  quotes: readonly Quote[],
  idBySymbol: ReadonlyMap<string, number>,
  fallbackNow: Date,
): QuoteRow[] {
  const byInstrument = new Map<number, QuoteRow>();
  for (const quote of quotes) {
    const instrumentId = idBySymbol.get(quote.symbol);
    if (instrumentId === undefined) continue;
    const numbers = [
      quote.price,
      quote.change,
      quote.changePercent,
      quote.volume,
      quote.previousClose,
      quote.dayHigh,
      quote.dayLow,
    ];
    if (!numbers.every(Number.isFinite)) continue;
    const quotedAt = new Date(quote.updatedAt);
    byInstrument.set(instrumentId, {
      instrument_id: instrumentId,
      price: quote.price,
      change: quote.change,
      change_percent: quote.changePercent,
      volume: quote.volume,
      previous_close: quote.previousClose,
      day_high: quote.dayHigh,
      day_low: quote.dayLow,
      quoted_at: (Number.isNaN(quotedAt.getTime()) ? fallbackNow : quotedAt).toISOString(),
    });
  }
  return [...byInstrument.values()];
}

/** `INSERT ... ON CONFLICT (instrument_id) DO UPDATE` de un lote de cotizaciones. */
export function quoteUpsertSql(rows: readonly QuoteRow[]): Prisma.Sql {
  return Prisma.sql`
    INSERT INTO quotes_latest (
      instrument_id, price, change, change_percent, volume, previous_close, day_high, day_low,
      quoted_at, updated_at
    )
    SELECT
      r.instrument_id, r.price, r.change, r.change_percent, r.volume, r.previous_close,
      r.day_high, r.day_low, r.quoted_at, now()
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
      instrument_id int, price double precision, change double precision,
      change_percent double precision, volume double precision, previous_close double precision,
      day_high double precision, day_low double precision, quoted_at timestamptz
    )
    ON CONFLICT (instrument_id) DO UPDATE SET
      price = EXCLUDED.price,
      change = EXCLUDED.change,
      change_percent = EXCLUDED.change_percent,
      volume = EXCLUDED.volume,
      previous_close = EXCLUDED.previous_close,
      day_high = EXCLUDED.day_high,
      day_low = EXCLUDED.day_low,
      quoted_at = EXCLUDED.quoted_at,
      updated_at = now()
  `;
}
