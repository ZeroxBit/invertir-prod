import { PIVOT_LABELS, PIVOT_METHOD_IDS, type Candle, type PivotRow } from '@invertir/shared';
import { pivotPoints } from '@invertir/indicators';

import { PRICE_DECIMALS, roundTo } from './numbers';

/**
 * Puntos pivote (clásico, Fibonacci, Camarilla, Woodie y DeMark) de la última vela CERRADA: la
 * PENÚLTIMA, porque la última está en curso (o es la provisional del día).
 *
 * @param candles Velas en orden cronológico ascendente.
 * @returns Cinco filas; lista vacía si hay menos de 2 velas (no hay ninguna cerrada) o la vela
 * cerrada no tiene precios válidos.
 */
export function computePivots(candles: readonly Candle[]): PivotRow[] {
  const previous = candles[candles.length - 2];
  if (previous === undefined) return [];
  const prices = [previous.open, previous.high, previous.low, previous.close];
  if (!prices.every(Number.isFinite)) return [];

  return PIVOT_METHOD_IDS.map((method) => {
    const levels = pivotPoints(previous, method);
    const row: PivotRow = {
      method,
      label: PIVOT_LABELS[method],
      s1: roundTo(levels.s1, PRICE_DECIMALS),
      pivot: roundTo(levels.pivot, PRICE_DECIMALS),
      r1: roundTo(levels.r1, PRICE_DECIMALS),
    };
    if (levels.s3 !== undefined) row.s3 = roundTo(levels.s3, PRICE_DECIMALS);
    if (levels.s2 !== undefined) row.s2 = roundTo(levels.s2, PRICE_DECIMALS);
    if (levels.r2 !== undefined) row.r2 = roundTo(levels.r2, PRICE_DECIMALS);
    if (levels.r3 !== undefined) row.r3 = roundTo(levels.r3, PRICE_DECIMALS);
    return row;
  });
}
