/**
 * Formas (parciales) de las respuestas de la API REST de Twelve Data.
 *
 * Twelve Data devuelve casi todos los números como cadenas de texto. Todos los campos se
 * declaran opcionales y `unknown`-tolerantes porque la API puede omitirlos según el tipo de
 * instrumento (por ejemplo, las divisas y la cripto no traen `volume`).
 */

/** Valor numérico tal como lo devuelve la API: cadena (lo habitual) o número. */
export type TdNumeric = string | number;

/** Cuerpo de error: `{ code, message, status: 'error' }`. */
export interface TdErrorBody {
  code?: number;
  message?: string;
  status: 'error';
}

/** Cotización de `/quote`. */
export interface TdQuote {
  symbol?: string;
  name?: string;
  exchange?: string;
  mic_code?: string;
  currency?: string;
  datetime?: string;
  timestamp?: number;
  last_quote_at?: number;
  open?: TdNumeric;
  high?: TdNumeric;
  low?: TdNumeric;
  close?: TdNumeric;
  volume?: TdNumeric;
  previous_close?: TdNumeric;
  change?: TdNumeric;
  percent_change?: TdNumeric;
  /** Presente (con `status: 'error'`) en las entradas fallidas de una respuesta de varios símbolos. */
  status?: string;
  code?: number;
  message?: string;
}

/** Vela de `/time_series`. */
export interface TdTimeSeriesValue {
  /** `YYYY-MM-DD HH:mm:ss` (intradía) o `YYYY-MM-DD` (diaria o mayor). */
  datetime?: string;
  open?: TdNumeric;
  high?: TdNumeric;
  low?: TdNumeric;
  close?: TdNumeric;
  volume?: TdNumeric;
}

/** Respuesta de `/time_series`. */
export interface TdTimeSeries {
  meta?: { symbol?: string; interval?: string };
  values?: TdTimeSeriesValue[];
  status?: string;
}

/** Fila de `/stocks` y `/etfs`. */
export interface TdStockRow {
  symbol?: string;
  name?: string;
  currency?: string;
  exchange?: string;
  mic_code?: string;
  country?: string;
  type?: string;
  isin?: string;
}

/** Fila de `/forex_pairs`. */
export interface TdForexRow {
  symbol?: string;
  currency_group?: string;
  currency_base?: string;
  currency_quote?: string;
}

/** Fila de `/cryptocurrencies`. */
export interface TdCryptoRow {
  symbol?: string;
  available_exchanges?: string[];
  currency_base?: string;
  currency_quote?: string;
}

/** Fila de `/symbol_search`. */
export interface TdSearchRow {
  symbol?: string;
  instrument_name?: string;
  exchange?: string;
  mic_code?: string;
  instrument_type?: string;
  country?: string;
  currency?: string;
}

/** Respuesta de los endpoints de listas (`{ data: [...] }`). */
export interface TdListResponse<T> {
  data?: T[];
  count?: number;
  status?: string;
}
