import { emaCore } from './moving-averages';
import { assertPeriod, nullSeries, onValid, runSegments } from './internal';
import type { NumberArray, Series } from './types';

/** MACD: línea, señal e histograma. */
export interface MacdResult {
  macd: Series;
  signal: Series;
  histogram: Series;
}

const KEYS = ['macd', 'signal', 'histogram'] as const;

function macdCore(values: NumberArray, fast: number, slow: number, signalPeriod: number) {
  const n = values.length;
  const macd = nullSeries(n);
  const histogram = nullSeries(n);
  const fastEma = emaCore(values, fast);
  const slowEma = emaCore(values, slow);
  for (let i = 0; i < n; i++) {
    const f = fastEma[i];
    const s = slowEma[i];
    if (f != null && s != null) macd[i] = f - s;
  }
  const signal = onValid(macd, (dense) => emaCore(dense, signalPeriod));
  for (let i = 0; i < n; i++) {
    const m = macd[i];
    const s = signal[i];
    if (m != null && s != null) histogram[i] = m - s;
  }
  return { macd, signal, histogram };
}

/**
 * MACD: EMA(`fast`) − EMA(`slow`) del cierre, su señal (EMA(`signal`) de la línea MACD) y el
 * histograma (MACD − señal). Cada EMA arranca con su SMA.
 *
 * La línea MACD existe desde el índice `max(fast, slow) - 1`; la señal y el histograma, `signal - 1`
 * posiciones después (la línea MACD se muestra antes que la señal; TA-Lib esperaría a la señal).
 * @throws {RangeError} si algún periodo no es un entero >= 1.
 */
export function macd(values: NumberArray, fast = 12, slow = 26, signal = 9): MacdResult {
  assertPeriod('fast', fast);
  assertPeriod('slow', slow);
  assertPeriod('signal', signal);
  return runSegments([values], KEYS, ([v]) => macdCore(v, fast, slow, signal));
}
