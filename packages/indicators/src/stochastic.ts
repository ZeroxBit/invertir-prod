import { rsiCore } from './rsi';
import { smaCore } from './moving-averages';
import {
  assertPeriod,
  assertSameLength,
  nullSeries,
  onValid,
  rollingMax,
  rollingMin,
  runSegments,
  runSegments1,
} from './internal';
import type { NumberArray, Series } from './types';

/** Valor neutro cuando el rango de la ventana es cero (máximo = mínimo). */
export const STOCHASTIC_FLAT = 50;
/** Valor neutro de Williams %R cuando el rango de la ventana es cero. */
export const WILLIAMS_R_FLAT = -50;

/** Oscilador estocástico: líneas %K y %D. */
export interface StochasticResult {
  k: Series;
  d: Series;
}

const KD_KEYS = ['k', 'd'] as const;

/** %K rápido: posición del cierre dentro del rango [mínimo de lows, máximo de highs]. */
function fastK(high: NumberArray, low: NumberArray, close: NumberArray, period: number): Series {
  const n = close.length;
  const out = nullSeries(n);
  const highest = rollingMax(high, period);
  const lowest = rollingMin(low, period);
  for (let i = period - 1; i < n; i++) {
    const hh = highest[i]!;
    const ll = lowest[i]!;
    const range = hh - ll;
    out[i] = range > 0 ? (100 * (close[i]! - ll)) / range : STOCHASTIC_FLAT;
  }
  return out;
}

/** Suaviza con una SMA una serie que puede tener nulos de arranque. */
function smoothed(series: Series, period: number): Series {
  return onValid(series, (dense) => smaCore(dense, period));
}

/**
 * Estocástico LENTO: %K rápido = 100·(C − mín(L, `kPeriod`)) / (máx(H, `kPeriod`) − mín(L, `kPeriod`));
 * %K = SMA(`kSmooth`) del %K rápido; %D = SMA(`dSmooth`) de %K. Escala 0 a 100. Si el rango de la
 * ventana es 0, el %K rápido vale 50 (neutro).
 * @throws {RangeError} si algún periodo no es un entero >= 1 o los arrays difieren en longitud.
 */
export function stochastic(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  kPeriod = 14,
  kSmooth = 3,
  dSmooth = 3,
): StochasticResult {
  assertPeriod('kPeriod', kPeriod);
  assertPeriod('kSmooth', kSmooth);
  assertPeriod('dSmooth', dSmooth);
  assertSameLength('stochastic', { high, low, close });
  return runSegments([high, low, close], KD_KEYS, ([h, l, c]) => {
    const k = smoothed(fastK(h, l, c, kPeriod), kSmooth);
    return { k, d: smoothed(k, dSmooth) };
  });
}

/**
 * Stochastic RSI: estocástico del RSI(`rsiPeriod`) sobre una ventana de `stochPeriod` valores
 * (0 a 100); K = SMA(`kSmooth`) de ese valor bruto; D = SMA(`dSmooth`) de K. Si el rango del RSI
 * en la ventana es 0, el valor bruto vale 50 (neutro).
 * @throws {RangeError} si algún periodo no es un entero >= 1.
 */
export function stochRsi(
  values: NumberArray,
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3,
): StochasticResult {
  assertPeriod('rsiPeriod', rsiPeriod);
  assertPeriod('stochPeriod', stochPeriod);
  assertPeriod('kSmooth', kSmooth);
  assertPeriod('dSmooth', dSmooth);
  return runSegments([values], KD_KEYS, ([v]) => {
    const raw = onValid(rsiCore(v, rsiPeriod), (dense) => {
      return fastK(dense, dense, dense, stochPeriod);
    });
    const k = smoothed(raw, kSmooth);
    return { k, d: smoothed(k, dSmooth) };
  });
}

/**
 * Williams %R: −100·(máx(H) − C) / (máx(H) − mín(L)) sobre `period` velas. Escala −100 a 0. Si el
 * rango de la ventana es 0, vale −50 (neutro). Los primeros `period - 1` valores son `null`.
 * @throws {RangeError} si `period` no es un entero >= 1 o los arrays difieren en longitud.
 */
export function williamsR(
  high: NumberArray,
  low: NumberArray,
  close: NumberArray,
  period = 14,
): Series {
  assertPeriod('period', period);
  assertSameLength('williamsR', { high, low, close });
  return runSegments1([high, low, close], ([h, l, c]) => {
    const out = nullSeries(c.length);
    const highest = rollingMax(h, period);
    const lowest = rollingMin(l, period);
    for (let i = period - 1; i < c.length; i++) {
      const hh = highest[i]!;
      const range = hh - lowest[i]!;
      out[i] = range > 0 ? (-100 * (hh - c[i]!)) / range : WILLIAMS_R_FLAT;
    }
    return out;
  });
}
