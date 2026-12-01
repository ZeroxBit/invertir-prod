import type { Candle, Instrument, InstrumentType, Quote, Timeframe } from './market';

/** Número de velas que devuelve `GET /instruments/:symbol/candles` si no se indica `limit`. */
export const CANDLES_DEFAULT_LIMIT = 500;

/** Número máximo de velas que se pueden pedir en una sola consulta (`limit`). */
export const CANDLES_MAX_LIMIT = 5000;

/** Resumen de un instrumento: es cada resultado de `GET /instruments/search?q=`. */
export interface InstrumentSummary {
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
  /**
   * Código MIC de la bolsa donde cotiza (ISO 10383, por ejemplo `XNGS` para Nasdaq). No lo tienen
   * las divisas ni las criptomonedas.
   */
  micCode?: string;
}

/** Respuesta de `GET /instruments/search?q=`. */
export interface SearchResponse {
  /** Instrumentos que coinciden con la búsqueda, ordenados por relevancia. */
  results: InstrumentSummary[];
}

/** Respuesta de `GET /instruments/:symbol`: el instrumento con su última cotización. */
export interface InstrumentDetail extends Instrument {
  /** Última cotización conocida, o `null` si todavía no hay ninguna. */
  quote: Quote | null;
  /** `false` si el instrumento solo tiene velas diarias (ETF irlandeses). */
  intraday: boolean;
}

/** Parámetros de consulta de `GET /instruments/:symbol/candles`. */
export interface CandlesQuery {
  /** Intervalo de las velas. */
  interval: Timeframe;
  /** Inicio del rango (inclusive), en formato ISO 8601. */
  from?: string;
  /** Fin del rango, en formato ISO 8601. */
  to?: string;
  /**
   * Número máximo de velas a devolver: por defecto {@link CANDLES_DEFAULT_LIMIT} y como máximo
   * {@link CANDLES_MAX_LIMIT}.
   */
  limit?: number;
}

/** Respuesta de `GET /instruments/:symbol/candles`. */
export interface CandlesResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Intervalo de las velas devueltas. */
  interval: Timeframe;
  /**
   * Velas en orden cronológico ascendente (la más antigua primero), que es el orden que espera
   * Lightweight Charts.
   */
  candles: Candle[];
}

/** Cuerpo de las respuestas de error de la API, con la misma forma que los errores de NestJS. */
export interface ApiErrorBody {
  /** Código de estado HTTP. */
  statusCode: number;
  /** Descripción del error; es una lista cuando falla la validación de varios campos. */
  message: string | string[];
  /** Nombre del estado HTTP (por ejemplo, `Bad Request`). */
  error?: string;
}
