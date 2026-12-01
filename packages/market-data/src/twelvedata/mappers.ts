import {
  isIntraday,
  isValidSymbol,
  sessionDateToUnix,
  type Candle,
  type Quote,
  type Timeframe,
  type Instrument,
  type InstrumentSummary,
} from '@invertir/shared';

import { toNumber } from '../internal/http';
import type {
  TdCryptoRow,
  TdForexRow,
  TdQuote,
  TdSearchRow,
  TdStockRow,
  TdTimeSeriesValue,
} from './types';

/** Equivalencia entre los `Timeframe` de la plataforma y los `interval` de Twelve Data. */
export const INTERVAL_MAP: Readonly<Record<Timeframe, string>> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1h',
  '4h': '4h',
  '1d': '1day',
  '1w': '1week',
  '1M': '1month',
};

/**
 * Códigos MIC de las únicas bolsas de EE.UU. que admite el catálogo: NYSE (`XNYS`), Nasdaq
 * (`XNAS`, `XNGS`, `XNMS`, `XNCM`), NYSE Arca (`ARCX`), BATS (`BATS`) y NYSE American (`XASE`).
 * Los valores de OTC, IEX y otras bolsas menores se descartan.
 */
export const ALLOWED_US_MICS: ReadonlySet<string> = new Set([
  'XNYS',
  'XNAS',
  'XNGS',
  'XNMS',
  'XNCM',
  'ARCX',
  'BATS',
  'XASE',
]);

/**
 * Prioridad de una bolsa al deduplicar un símbolo: 0 para las de listado principal y 1 para BATS,
 * donde también se negocian valores listados en otras bolsas. `undefined` si no está admitida.
 */
function usMicRank(mic: string): number | undefined {
  if (!ALLOWED_US_MICS.has(mic)) return undefined;
  return mic === 'BATS' ? 1 : 0;
}

const US_COUNTRY = 'United States';

/** Un instrumento junto con su prioridad de bolsa (0 = listado principal, 1 = BATS). */
export interface RankedInstrument {
  instrument: Instrument;
  rank: number;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Descarta el marcador `request_access_via_add_ons` que devuelve la API en lugar del ISIN. */
function cleanIsin(value: unknown): string | undefined {
  const isin = text(value);
  return isin !== '' && !/^request_access/i.test(isin) ? isin : undefined;
}

function isoFromUnix(seconds: number | undefined): string | undefined {
  if (seconds === undefined || seconds <= 0) return undefined;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * Convierte una cotización de `/quote` a `Quote`. Devuelve `undefined` si es una entrada de error
 * o no trae precio.
 *
 * `updatedAt` sale de `last_quote_at` o, si falta, de `timestamp`.
 */
export function mapQuote(raw: TdQuote, symbol: string): Quote | undefined {
  if (raw.status === 'error') return undefined;
  const price = toNumber(raw.close);
  if (price === undefined) return undefined;

  const previousClose = toNumber(raw.previous_close) ?? price;
  const change = toNumber(raw.change) ?? price - previousClose;
  const changePercent =
    toNumber(raw.percent_change) ?? (previousClose !== 0 ? (change / previousClose) * 100 : 0);

  let updatedAt = isoFromUnix(toNumber(raw.last_quote_at)) ?? isoFromUnix(toNumber(raw.timestamp));
  if (updatedAt === undefined && typeof raw.datetime === 'string') {
    try {
      updatedAt = isoFromUnix(sessionDateToUnix(raw.datetime.slice(0, 10)));
    } catch {
      updatedAt = undefined;
    }
  }

  return {
    symbol,
    price,
    change,
    changePercent,
    volume: toNumber(raw.volume) ?? 0,
    previousClose,
    dayHigh: toNumber(raw.high) ?? price,
    dayLow: toNumber(raw.low) ?? price,
    updatedAt: updatedAt ?? new Date().toISOString(),
  };
}

const DATETIME_PATTERN = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}):(\d{2}):(\d{2}))?$/;

/**
 * Convierte el `datetime` de una vela a segundos Unix (UTC), según la convención de la
 * plataforma: los intervalos intradía conservan la hora y los demás llevan las 00:00 UTC de la
 * fecha de la sesión. Devuelve `undefined` si el texto no es válido.
 */
export function parseCandleTime(value: unknown, interval: Timeframe): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = DATETIME_PATTERN.exec(value.trim());
  if (!match) return undefined;
  let dayStart: number;
  try {
    dayStart = sessionDateToUnix(match[1] as string);
  } catch {
    return undefined;
  }
  if (!isIntraday(interval) || match[2] === undefined) return dayStart;
  return dayStart + Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4]);
}

function mapCandle(raw: TdTimeSeriesValue, interval: Timeframe): Candle | undefined {
  const time = parseCandleTime(raw.datetime, interval);
  const open = toNumber(raw.open);
  const high = toNumber(raw.high);
  const low = toNumber(raw.low);
  const close = toNumber(raw.close);
  if (
    time === undefined ||
    open === undefined ||
    high === undefined ||
    low === undefined ||
    close === undefined
  ) {
    return undefined;
  }
  // Las divisas y la cripto no traen volumen.
  return { time, open, high, low, close, volume: toNumber(raw.volume) ?? 0 };
}

/**
 * Convierte los `values` de `/time_series` (en orden descendente) a velas en orden ascendente,
 * sin duplicados. Descarta las filas incompletas.
 */
export function mapCandles(values: readonly TdTimeSeriesValue[], interval: Timeframe): Candle[] {
  const candles: Candle[] = [];
  for (const value of values) {
    const candle = mapCandle(value, interval);
    if (candle) candles.push(candle);
  }
  candles.sort((a, b) => a.time - b.time);
  return candles.filter((candle, i) => i === 0 || candle.time !== candles[i - 1]?.time);
}

/** Indica si un par de divisas pertenece al catálogo: cotizado en USD, o USD/MXN. */
export function isForexInScope(symbol: string): boolean {
  return symbol.endsWith('/USD') || symbol === 'USD/MXN';
}

/** Indica si una criptomoneda pertenece al catálogo: solo contra USD. */
export function isCryptoInScope(symbol: string): boolean {
  return symbol.endsWith('/USD');
}

function quoteCurrency(symbol: string): string {
  return symbol.split('/')[1] ?? 'USD';
}

/**
 * Convierte una fila de `/stocks` o `/etfs`. Descarta los símbolos inválidos, los valores de otros
 * países y los de bolsas que no están en {@link ALLOWED_US_MICS} (OTC, IEX, etc.).
 */
export function mapEquityRow(row: TdStockRow, type: 'stock' | 'etf'): RankedInstrument | undefined {
  const symbol = row.symbol;
  if (!isValidSymbol(symbol)) return undefined;
  const country = text(row.country);
  if (country !== '' && country !== US_COUNTRY) return undefined;
  const mic = text(row.mic_code);
  const rank = usMicRank(mic);
  if (rank === undefined) return undefined;

  const instrument: Instrument = {
    symbol,
    name: text(row.name) || symbol,
    exchange: text(row.exchange) || mic,
    type,
    currency: text(row.currency) || 'USD',
    micCode: mic,
  };
  if (country !== '') instrument.country = country;
  const isin = cleanIsin(row.isin);
  if (isin !== undefined) instrument.isin = isin;
  return { instrument, rank };
}

function pairName(base: unknown, quote: unknown, symbol: string): string {
  const b = text(base);
  const q = text(quote);
  return b !== '' && q !== '' ? `${b} / ${q}` : symbol;
}

/** Convierte una fila de `/forex_pairs`; solo pares cotizados en USD o USD/MXN. */
export function mapForexRow(row: TdForexRow): RankedInstrument | undefined {
  const symbol = row.symbol;
  if (!isValidSymbol(symbol) || !isForexInScope(symbol)) return undefined;
  return {
    instrument: {
      symbol,
      name: pairName(row.currency_base, row.currency_quote, symbol),
      exchange: 'FOREX',
      type: 'forex',
      currency: quoteCurrency(symbol),
    },
    rank: 0,
  };
}

/** Convierte una fila de `/cryptocurrencies`; solo pares contra USD. */
export function mapCryptoRow(row: TdCryptoRow): RankedInstrument | undefined {
  const symbol = row.symbol;
  if (!isValidSymbol(symbol) || !isCryptoInScope(symbol)) return undefined;
  return {
    instrument: {
      symbol,
      name: pairName(row.currency_base, row.currency_quote, symbol),
      exchange: 'CRYPTO',
      type: 'crypto',
      currency: quoteCurrency(symbol),
    },
    rank: 0,
  };
}

/**
 * Deduplica por símbolo conservando, de cada uno, la fila de menor `rank` (bolsa principal de
 * EE.UU. antes que IEX, OTC u otras); a igualdad, la primera. Respeta el orden de aparición.
 */
export function dedupeBySymbol(items: readonly RankedInstrument[]): Instrument[] {
  const best = new Map<string, RankedInstrument>();
  for (const item of items) {
    const current = best.get(item.instrument.symbol);
    if (current === undefined || item.rank < current.rank) {
      best.set(item.instrument.symbol, item);
    }
  }
  return [...best.values()].map((item) => item.instrument);
}

/** Clase de instrumento según el `instrument_type` de `/symbol_search`; `undefined` si no aplica. */
function classifySearchType(value: unknown): InstrumentSummary['type'] | undefined {
  const type = text(value).toLowerCase();
  if (type === 'physical currency') return 'forex';
  if (type === 'digital currency') return 'crypto';
  if (/\betf\b|exchange.traded/.test(type)) return 'etf';
  if (/index|mutual fund|bond|commodity|option|future/.test(type)) return undefined;
  return 'stock';
}

/**
 * Convierte una fila de `/symbol_search`. Solo se admiten valores de EE.UU. (`country` igual a
 * `United States`) de las bolsas de {@link ALLOWED_US_MICS}, con su `micCode`, y las divisas y
 * criptomonedas que forman parte del catálogo.
 */
export function mapSearchRow(row: TdSearchRow): RankedInstrument | undefined {
  const symbol = row.symbol;
  if (!isValidSymbol(symbol)) return undefined;
  const type = classifySearchType(row.instrument_type);
  if (type === undefined) return undefined;

  if (type === 'forex' || type === 'crypto') {
    const inScope = type === 'forex' ? isForexInScope(symbol) : isCryptoInScope(symbol);
    if (!inScope) return undefined;
    return {
      rank: 0,
      instrument: {
        symbol,
        name: text(row.instrument_name) || symbol,
        exchange: type === 'forex' ? 'FOREX' : 'CRYPTO',
        type,
        currency: quoteCurrency(symbol),
      },
    };
  }

  if (text(row.country) !== US_COUNTRY) return undefined;
  const mic = text(row.mic_code);
  const rank = usMicRank(mic);
  if (rank === undefined) return undefined;
  return {
    rank,
    instrument: {
      symbol,
      name: text(row.instrument_name) || symbol,
      exchange: text(row.exchange) || mic,
      type,
      currency: text(row.currency) || 'USD',
      micCode: mic,
    },
  };
}

/** Extrae el resumen de un instrumento (sin los campos opcionales del catálogo, salvo `micCode`). */
export function toSummary(instrument: Instrument): InstrumentSummary {
  const summary: InstrumentSummary = {
    symbol: instrument.symbol,
    name: instrument.name,
    exchange: instrument.exchange,
    type: instrument.type,
    currency: instrument.currency,
  };
  if (instrument.micCode !== undefined) summary.micCode = instrument.micCode;
  return summary;
}
