/** Tipos de instrumento financiero soportados por la plataforma. */
export const INSTRUMENT_TYPES = [
  'stock',
  'index',
  'etf',
  'forex',
  'crypto',
  'commodity',
  'bond',
] as const;

/** Tipo de instrumento financiero (acción, índice, ETF, divisa, cripto, materia prima o bono). */
export type InstrumentType = (typeof INSTRUMENT_TYPES)[number];

/** Intervalos de tiempo (timeframes) disponibles para las velas, de menor a mayor. */
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M'] as const;

/** Intervalo de tiempo de una vela. Nótese que `1m` es un minuto y `1M` es un mes. */
export type Timeframe = (typeof TIMEFRAMES)[number];

/** Comprueba si un valor desconocido es un `Timeframe` válido (distingue mayúsculas). */
export function isTimeframe(value: unknown): value is Timeframe {
  return typeof value === 'string' && (TIMEFRAMES as readonly string[]).includes(value);
}

/** Instrumento financiero negociable en un mercado. */
export interface Instrument {
  /** Símbolo o ticker (por ejemplo, `AAPL`). */
  symbol: string;
  /** Nombre completo del instrumento. */
  name: string;
  /** Mercado o bolsa donde cotiza. */
  exchange: string;
  /** Clase de instrumento. */
  type: InstrumentType;
  /** Divisa de cotización (código ISO 4217, por ejemplo, `USD`). */
  currency: string;
  /** País de origen o de la sede del emisor. */
  country?: string;
  /** Sector económico. */
  sector?: string;
  /** Industria dentro del sector. */
  industry?: string;
  /** Código ISIN del valor. */
  isin?: string;
  /**
   * Código MIC de la bolsa donde cotiza (ISO 10383, por ejemplo `XNGS` para Nasdaq o `XLON` para
   * Londres). No lo tienen las divisas ni las criptomonedas.
   */
  micCode?: string;
}

/** Cotización actual de un instrumento. */
export interface Quote {
  /** Símbolo del instrumento cotizado. */
  symbol: string;
  /** Último precio. */
  price: number;
  /** Variación absoluta respecto al cierre anterior. */
  change: number;
  /** Variación porcentual respecto al cierre anterior. */
  changePercent: number;
  /** Volumen negociado en la sesión. */
  volume: number;
  /** Precio de cierre de la sesión anterior. */
  previousClose: number;
  /** Máximo de la sesión. */
  dayHigh: number;
  /** Mínimo de la sesión. */
  dayLow: number;
  /** Fecha de la última actualización, en formato ISO 8601. */
  updatedAt: string;
}

/** Vela OHLCV (apertura, máximo, mínimo, cierre y volumen) de un intervalo de tiempo. */
export interface Candle {
  /** Inicio de la vela en segundos Unix (UTC), el formato que usa Lightweight Charts. */
  time: number;
  /** Precio de apertura. */
  open: number;
  /** Precio máximo. */
  high: number;
  /** Precio mínimo. */
  low: number;
  /** Precio de cierre. */
  close: number;
  /** Volumen negociado en el intervalo. */
  volume: number;
}
