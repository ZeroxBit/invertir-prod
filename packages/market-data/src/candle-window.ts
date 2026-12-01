import { CANDLES_DEFAULT_LIMIT, CANDLES_MAX_LIMIT } from '@invertir/shared';

import { MarketDataError } from './errors';
import type { GetCandlesOptions } from './provider';

/** Rango y tamaño ya validados de una consulta de velas. */
export interface CandleWindow {
  /** Inicio del rango en segundos Unix (`-Infinity` si no hay). */
  fromSec: number;
  /** Fin del rango en segundos Unix (`Infinity` si no hay). */
  toSec: number;
  /** Número máximo de velas a devolver (entre 1 y 5000). */
  maxCandles: number;
}

/**
 * Valida las opciones de `getCandles` y calcula el rango y el tamaño: sin `limit` son 500 velas o,
 * si se indica `from`, todo el rango hasta 5000.
 *
 * @throws {MarketDataError} `bad_request` si `limit` no es un entero positivo o una fecha es inválida.
 */
export function resolveCandleWindow(opts: GetCandlesOptions): CandleWindow {
  const { from, to, limit } = opts;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new MarketDataError('bad_request', 'limit debe ser un entero positivo');
  }
  for (const date of [from, to]) {
    if (date !== undefined && Number.isNaN(date.getTime())) {
      throw new MarketDataError('bad_request', 'Fecha inválida en el rango de velas');
    }
  }
  return {
    fromSec: from ? Math.floor(from.getTime() / 1000) : Number.NEGATIVE_INFINITY,
    toSec: to ? Math.floor(to.getTime() / 1000) : Number.POSITIVE_INFINITY,
    maxCandles: Math.min(
      limit ?? (from ? CANDLES_MAX_LIMIT : CANDLES_DEFAULT_LIMIT),
      CANDLES_MAX_LIMIT,
    ),
  };
}
