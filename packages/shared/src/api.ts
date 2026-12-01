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

/**
 * Estadísticas de un instrumento, calculadas con sus velas diarias de los últimos 365 días.
 */
export interface InstrumentStats {
  /** Máximo de las últimas 52 semanas (el mayor `high` de las velas diarias usadas). */
  fiftyTwoWeekHigh: number;
  /** Mínimo de las últimas 52 semanas (el menor `low` de las velas diarias usadas). */
  fiftyTwoWeekLow: number;
  /**
   * Volumen medio de las últimas 30 sesiones, o `null` si no se puede calcular (por ejemplo, la
   * cripto y las divisas no traen volumen).
   */
  averageVolume30d: number | null;
  /** Número de velas diarias con las que se calcularon las estadísticas. */
  sessions: number;
}

/** Respuesta de `GET /instruments/:symbol`: el instrumento con su última cotización. */
export interface InstrumentDetail extends Instrument {
  /** Última cotización conocida, o `null` si todavía no hay ninguna. */
  quote: Quote | null;
  /** `false` si el instrumento solo tiene velas diarias (ETF irlandeses). */
  intraday: boolean;
  /**
   * `true` si el worker sigue el instrumento (`is_tracked`). Los que no se siguen no tienen
   * cotización ni velas.
   */
  tracked: boolean;
  /**
   * Estadísticas de las velas diarias de los últimos 365 días, o `null` si el instrumento no tiene
   * velas diarias.
   */
  stats: InstrumentStats | null;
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
