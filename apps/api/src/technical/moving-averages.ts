import type { MovingAverageReading, MovingAverageRow, Signal } from '@invertir/shared';
import { ema, sma } from '@invertir/indicators';

import { PRICE_DECIMALS, compare, roundTo } from './numbers';

/** Periodos de las medias móviles, en velas. */
export const MOVING_AVERAGE_PERIODS = [5, 10, 20, 50, 100, 200] as const;

/**
 * Lectura de una media: compra si el precio está por encima de la media, venta si está por debajo
 * y neutral si son iguales (con la tolerancia de {@link compare}). Sin media ("Sin datos") no hay
 * señal y no cuenta en el resumen.
 */
function reading(price: number, average: number | null | undefined): MovingAverageReading {
  if (average === null || average === undefined) return { value: null, signal: null };
  const direction = compare(price, average);
  const signal: Signal = direction > 0 ? 'buy' : direction < 0 ? 'sell' : 'neutral';
  return { value: roundTo(average, PRICE_DECIMALS), signal };
}

/**
 * Medias móviles simples y exponenciales de 5, 10, 20, 50, 100 y 200 periodos, con la señal de cada
 * una respecto al ÚLTIMO cierre. Las medias que no tienen velas suficientes (la de 200 con 150
 * velas) quedan sin valor ni señal.
 *
 * @param closes Cierres en orden cronológico ascendente.
 * @returns Una fila por periodo; lista vacía si no hay cierres.
 */
export function evaluateMovingAverages(closes: readonly number[]): MovingAverageRow[] {
  const last = closes.length - 1;
  if (last < 0) return [];
  const price = closes[last] as number;
  return MOVING_AVERAGE_PERIODS.map((period) => ({
    period,
    simple: reading(price, sma(closes, period)[last]),
    exponential: reading(price, ema(closes, period)[last]),
  }));
}
