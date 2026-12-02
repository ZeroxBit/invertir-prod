import { assertPeriod, nullSeries, runSegments1 } from './internal';
import type { NumberArray, Series } from './types';

/** RSI neutro que se devuelve cuando no hay ni subidas ni bajadas (serie plana). */
export const RSI_FLAT = 50;

function rsiFrom(averageGain: number, averageLoss: number): number {
  const total = averageGain + averageLoss;
  if (total === 0) return RSI_FLAT;
  return 100 * (averageGain / total);
}

/** RSI de Wilder sobre datos densos. O(n). */
export function rsiCore(values: NumberArray, period: number): Series {
  const n = values.length;
  const out = nullSeries(n);
  if (n <= period) return out; // hacen falta `period` variaciones, es decir `period + 1` valores

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const change = values[i]! - values[i - 1]!;
    if (change > 0) gains += change;
    else losses -= change;
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  out[period] = rsiFrom(averageGain, averageLoss);

  for (let i = period + 1; i < n; i++) {
    const change = values[i]! - values[i - 1]!;
    averageGain = (averageGain * (period - 1) + (change > 0 ? change : 0)) / period;
    averageLoss = (averageLoss * (period - 1) + (change < 0 ? -change : 0)) / period;
    out[i] = rsiFrom(averageGain, averageLoss);
  }
  return out;
}

/**
 * Índice de fuerza relativa de Wilder. Las medias de subidas y bajadas arrancan con la media
 * simple de las primeras `period` variaciones y siguen con el suavizado de Wilder. Los primeros
 * `period` valores son `null`.
 *
 * Casos límite: serie solo creciente → 100; solo decreciente → 0; serie plana (sin subidas ni
 * bajadas) → 50.
 * @throws {RangeError} si `period` no es un entero >= 1.
 */
export function rsi(values: NumberArray, period = 14): Series {
  assertPeriod('period', period);
  return runSegments1([values], ([v]) => rsiCore(v, period));
}
