import { assertFiniteAtLeast, assertPeriod, nullSeries, runSegments } from './internal';
import type { NumberArray, Series } from './types';

/** Bandas de Bollinger. */
export interface BollingerBands {
  middle: Series;
  upper: Series;
  lower: Series;
}

const KEYS = ['middle', 'upper', 'lower'] as const;

function bollingerCore(values: NumberArray, period: number, mult: number): BollingerBands {
  const n = values.length;
  const middle = nullSeries(n);
  const upper = nullSeries(n);
  const lower = nullSeries(n);
  if (n < period) return { middle, upper, lower };

  // Media y suma de cuadrados de las desviaciones (M2) con actualización deslizante: O(n).
  let mean = 0;
  for (let i = 0; i < period; i++) mean += values[i]!;
  mean /= period;
  let m2 = 0;
  for (let i = 0; i < period; i++) {
    const d = values[i]! - mean;
    m2 += d * d;
  }

  // Velas consecutivas, hasta la actual, con exactamente el mismo valor.
  let flatRun = 1;
  for (let i = 1; i < period - 1; i++) flatRun = values[i] === values[i - 1] ? flatRun + 1 : 1;

  for (let i = period - 1; i < n; i++) {
    if (i > 0) flatRun = values[i] === values[i - 1] ? flatRun + 1 : 1;
    if (i >= period) {
      const added = values[i]!;
      const removed = values[i - period]!;
      const newMean = mean + (added - removed) / period;
      m2 += (added - removed) * (added - newMean + removed - mean);
      mean = newMean;
      if (m2 < 0) m2 = 0; // el redondeo puede dejar un resto negativo diminuto
    }
    if (flatRun >= period) {
      // Ventana plana: sin dispersión exacta, sin restos de redondeo de ventanas anteriores.
      mean = values[i]!;
      m2 = 0;
    }
    // Desviación típica poblacional (divide entre N), igual que TA-Lib y Twelve Data.
    const deviation = mult * Math.sqrt(m2 / period);
    middle[i] = mean;
    upper[i] = mean + deviation;
    lower[i] = mean - deviation;
  }
  return { middle, upper, lower };
}

/**
 * Bandas de Bollinger: SMA(`period`) y esa media ± `mult` desviaciones típicas
 * POBLACIONALES (se divide entre N, no entre N - 1) de la misma ventana.
 * @throws {RangeError} si `period` no es un entero >= 1 o `mult` no es un número finito >= 0.
 */
export function bollinger(values: NumberArray, period = 20, mult = 2): BollingerBands {
  assertPeriod('period', period);
  assertFiniteAtLeast('mult', mult, 0);
  return runSegments([values], KEYS, ([v]) => bollingerCore(v, period, mult));
}
