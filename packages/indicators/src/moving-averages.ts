import { assertPeriod, nullSeries, runSegments1 } from './internal';
import type { NumberArray, Series } from './types';

/** SMA sobre datos densos (sin huecos), con una suma deslizante: O(n). */
export function smaCore(values: NumberArray, period: number): Series {
  const n = values.length;
  const out = nullSeries(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i]!;
    if (i >= period) sum -= values[i - period]!;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/** EMA sobre datos densos: arranque con la SMA de los primeros `period` valores. O(n). */
export function emaCore(values: NumberArray, period: number): Series {
  const n = values.length;
  const out = nullSeries(n);
  if (n < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i]!;
  let previous = sum / period;
  out[period - 1] = previous;
  for (let i = period; i < n; i++) {
    previous += k * (values[i]! - previous);
    out[i] = previous;
  }
  return out;
}

/** WMA sobre datos densos con sumas deslizantes: O(n). */
export function wmaCore(values: NumberArray, period: number): Series {
  const n = values.length;
  const out = nullSeries(n);
  if (n < period) return out;
  const divisor = (period * (period + 1)) / 2;
  let sum = 0; // suma simple de la ventana
  let weighted = 0; // suma ponderada: el valor más reciente pesa `period`, el más antiguo 1
  for (let i = 0; i < period; i++) {
    sum += values[i]!;
    weighted += values[i]! * (i + 1);
  }
  out[period - 1] = weighted / divisor;
  for (let i = period; i < n; i++) {
    weighted += period * values[i]! - sum;
    sum += values[i]! - values[i - period]!;
    out[i] = weighted / divisor;
  }
  return out;
}

/**
 * Media móvil simple. Los primeros `period - 1` valores son `null`.
 * @throws {RangeError} si `period` no es un entero >= 1.
 */
export function sma(values: NumberArray, period: number): Series {
  assertPeriod('period', period);
  return runSegments1([values], ([v]) => smaCore(v, period));
}

/**
 * Media móvil exponencial, con factor 2 / (period + 1). Arranca con la SMA de los primeros
 * `period` valores (como TA-Lib y Twelve Data); los primeros `period - 1` valores son `null`.
 * @throws {RangeError} si `period` no es un entero >= 1.
 */
export function ema(values: NumberArray, period: number): Series {
  assertPeriod('period', period);
  return runSegments1([values], ([v]) => emaCore(v, period));
}

/**
 * Media móvil ponderada linealmente: el valor más reciente pesa `period` y el más antiguo 1.
 * Los primeros `period - 1` valores son `null`.
 * @throws {RangeError} si `period` no es un entero >= 1.
 */
export function wma(values: NumberArray, period: number): Series {
  assertPeriod('period', period);
  return runSegments1([values], ([v]) => wmaCore(v, period));
}
