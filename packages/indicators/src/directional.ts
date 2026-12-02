import { assertPeriod, assertSameLength, nullSeries, runSegments, runSegments1 } from './internal';
import type { NumberArray, Series } from './types';

/** ADX con sus indicadores direccionales. */
export interface AdxResult {
  adx: Series;
  plusDi: Series;
  minusDi: Series;
}

const ADX_KEYS = ['adx', 'plusDi', 'minusDi'] as const;

/** Rango verdadero de la vela `i` (>= 1): el mayor de H−L, |H−cierre previo| y |L−cierre previo|. */
function trueRange(high: NumberArray, low: NumberArray, close: NumberArray, i: number): number {
  const previousClose = close[i - 1]!;
  return Math.max(
    high[i]! - low[i]!,
    Math.abs(high[i]! - previousClose),
    Math.abs(low[i]! - previousClose),
  );
}

/** ATR de Wilder sobre datos densos. O(n). */
export function atrCore(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  period: number,
): Series {
  const n = close.length;
  const out = nullSeries(n);
  if (n <= period) return out;
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trueRange(high, low, close, i);
  let atrValue = sum / period;
  out[period] = atrValue;
  for (let i = period + 1; i < n; i++) {
    atrValue = (atrValue * (period - 1) + trueRange(high, low, close, i)) / period;
    out[i] = atrValue;
  }
  return out;
}

/** ADX y DI de Wilder sobre datos densos. O(n). */
function adxCore(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  period: number,
): Record<(typeof ADX_KEYS)[number], Series> {
  const n = close.length;
  const adx = nullSeries(n);
  const plusDi = nullSeries(n);
  const minusDi = nullSeries(n);
  if (n <= period) return { adx, plusDi, minusDi };

  // Sumas suavizadas de +DM, −DM y rango verdadero. Las primeras son la suma de `period` valores.
  let plusDm = 0;
  let minusDm = 0;
  let tr = 0;
  let dxSum = 0;
  let adxValue = 0;

  for (let i = 1; i < n; i++) {
    const upMove = high[i]! - high[i - 1]!;
    const downMove = low[i - 1]! - low[i]!;
    const currentPlusDm = upMove > downMove && upMove > 0 ? upMove : 0;
    const currentMinusDm = downMove > upMove && downMove > 0 ? downMove : 0;
    const currentTr = trueRange(high, low, close, i);

    if (i <= period) {
      plusDm += currentPlusDm;
      minusDm += currentMinusDm;
      tr += currentTr;
    } else {
      plusDm += currentPlusDm - plusDm / period;
      minusDm += currentMinusDm - minusDm / period;
      tr += currentTr - tr / period;
    }
    if (i < period) continue;

    const plus = tr > 0 ? (100 * plusDm) / tr : 0;
    const minus = tr > 0 ? (100 * minusDm) / tr : 0;
    plusDi[i] = plus;
    minusDi[i] = minus;
    const diSum = plus + minus;
    const dx = diSum > 0 ? (100 * Math.abs(plus - minus)) / diSum : 0;

    // ADX: media de los primeros `period` DX y, después, suavizado de Wilder.
    if (i < 2 * period - 1) {
      dxSum += dx;
    } else if (i === 2 * period - 1) {
      dxSum += dx;
      adxValue = dxSum / period;
      adx[i] = adxValue;
    } else {
      adxValue = (adxValue * (period - 1) + dx) / period;
      adx[i] = adxValue;
    }
  }
  return { adx, plusDi, minusDi };
}

/**
 * Rango verdadero medio (ATR) de Wilder. El primer valor (índice `period`) es la media de los
 * primeros `period` rangos verdaderos (el de la primera vela no existe, no hay cierre previo) y
 * después se suaviza con el método de Wilder. Los primeros `period` valores son `null`.
 * @throws {RangeError} si `period` no es un entero >= 1 o los arrays difieren en longitud.
 */
export function atr(high: NumberArray, low: NumberArray, close: NumberArray, period = 14): Series {
  assertPeriod('period', period);
  assertSameLength('atr', { high, low, close });
  return runSegments1([high, low, close], ([h, l, c]) => atrCore(h, l, c, period));
}

/**
 * ADX de Wilder con +DI y −DI. +DI y −DI existen desde el índice `period` (suma de los primeros
 * `period` movimientos direccionales y rangos verdaderos, luego suavizado de Wilder); el ADX, desde
 * el índice `2·period − 1` (media de los primeros `period` DX, luego suavizado de Wilder). Si el
 * rango verdadero suavizado es 0, los DI y el DX valen 0.
 * @throws {RangeError} si `period` no es un entero >= 1 o los arrays difieren en longitud.
 */
export function adx(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  period = 14,
): AdxResult {
  assertPeriod('period', period);
  assertSameLength('adx', { high, low, close });
  return runSegments([high, low, close], ADX_KEYS, ([h, l, c]) => adxCore(h, l, c, period));
}
